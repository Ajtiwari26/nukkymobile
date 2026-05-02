/**
 * SystemIntelTool — Structured System Intelligence via dumpsys
 * 
 * Instead of passing raw dumpsys output to the LLM (thousands of lines),
 * this tool parses the output into clean JSON that the AI can reason about.
 */

import NukkyAdb from '../../modules/NativeAdb';

export const SystemIntelToolSchema = {
  type: "function",
  function: {
    name: "get_system_intelligence",
    description: "Get structured system information. Actions: cpu_usage, battery_info, battery_drain, thermal_info, memory_usage, network_usage, wifi_info, display_info, running_apps, wake_locks. Returns parsed JSON instead of raw text.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          enum: [
            "cpu_usage", "battery_info", "battery_drain", "thermal_info",
            "memory_usage", "network_usage", "wifi_info", "display_info",
            "running_apps", "wake_locks"
          ],
          description: "The type of system information to retrieve"
        }
      },
      required: ["query"]
    }
  }
};

const exec = async (cmd: string): Promise<string> => {
  try {
    const result = await NukkyAdb.execute(cmd, 30000);
    return result?.stdout?.trim() || '';
  } catch (e: any) {
    return `ERROR: ${e.message}`;
  }
};

export const executeSystemIntelTool = async (args: any): Promise<string> => {
  try {
    switch (args.query) {
      case 'cpu_usage': {
        const raw = await exec('dumpsys cpuinfo');
        // Parse "12% 1234/com.example.app: 8% user + 4% kernel"
        const lines = raw.split('\n').filter(l => l.includes('%'));
        const apps = lines.slice(0, 15).map(line => {
          const match = line.match(/(\d+\.?\d*)%\s+\d+\/([^\s:]+)/);
          if (match) return { cpu: parseFloat(match[1]), app: match[2] };
          return null;
        }).filter(Boolean);
        
        const totalMatch = raw.match(/(\d+\.?\d*)%\s+TOTAL/);
        return JSON.stringify({
          totalCpu: totalMatch ? parseFloat(totalMatch[1]) : 0,
          topApps: apps.slice(0, 10),
          raw: lines.slice(0, 5).join('\n')
        }, null, 2);
      }

      case 'battery_info': {
        const raw = await exec('dumpsys battery');
        const parse = (key: string) => {
          const m = raw.match(new RegExp(`${key}:\\s*(.+)`));
          return m ? m[1].trim() : 'unknown';
        };
        return JSON.stringify({
          level: parse('level'),
          status: parse('status'),
          health: parse('health'),
          temperature: `${parseInt(parse('temperature'), 10) / 10}°C`,
          voltage: `${parseInt(parse('voltage'), 10)}mV`,
          technology: parse('technology'),
          plugged: parse('plugged'),
        }, null, 2);
      }

      case 'thermal_info': {
        const raw = await exec('dumpsys thermalservice');
        const temps: { name: string; temp: string }[] = [];
        const matches = raw.matchAll(/Temperature\{.*?mValue=([\d.]+).*?mName=([^,}]+)/g);
        for (const m of matches) {
          temps.push({ name: m[2].trim(), temp: `${m[1]}°C` });
        }
        const throttling = raw.includes('THROTTLING_SEVERE') ? 'SEVERE' :
                          raw.includes('THROTTLING_MODERATE') ? 'MODERATE' :
                          raw.includes('THROTTLING_LIGHT') ? 'LIGHT' : 'NONE';
        return JSON.stringify({
          throttlingStatus: throttling,
          sensors: temps.slice(0, 15),
        }, null, 2);
      }

      case 'memory_usage': {
        // Use standard `dumpsys meminfo` (no --compact, which is unsupported on many OEMs)
        const raw = await exec('dumpsys meminfo');
        const lines = raw.split('\n');
        
        // Parse "Total RSS by process:" section
        // Lines look like: "    945,624K: system (pid 2785)"
        //              or: "    650,660K: com.instagram.android (pid 19491 / activities)"
        const apps = lines
          .filter(l => l.match(/^\s+[\d,]+K:\s+/))
          .slice(0, 15)
          .map(l => {
            const match = l.match(/^\s+([\d,]+)K:\s+(.+?)(?:\s+\(pid.*)?$/);
            if (match) {
              const memKb = parseInt(match[1].replace(/,/g, ''), 10);
              return { memMb: Math.round(memKb / 1024), app: match[2].trim() };
            }
            return null;
          }).filter(Boolean);
        
        const totalMatch = raw.match(/Total RAM:\s*([\d,]+)\s*K/i);
        const freeMatch = raw.match(/Free RAM:\s*([\d,]+)\s*K/i);
        return JSON.stringify({
          totalRamMb: totalMatch ? Math.round(parseInt(totalMatch[1].replace(/,/g, ''), 10) / 1024) : 0,
          freeRamMb: freeMatch ? Math.round(parseInt(freeMatch[1].replace(/,/g, ''), 10) / 1024) : 0,
          topMemoryApps: apps,
          _note: 'This is REAL data from dumpsys meminfo. Do NOT hallucinate. Report ONLY these apps.',
        }, null, 2);
      }

      case 'wifi_info': {
        const raw = await exec('dumpsys wifi | head -50');
        const ssidMatch = raw.match(/SSID:\s*"?([^"\n]+)/);
        const signalMatch = raw.match(/RSSI:\s*(-?\d+)/);
        const freqMatch = raw.match(/Frequency:\s*(\d+)/);
        const speedMatch = raw.match(/Link speed:\s*(\d+)/);
        return JSON.stringify({
          ssid: ssidMatch ? ssidMatch[1] : 'unknown',
          signalStrength: signalMatch ? `${signalMatch[1]} dBm` : 'unknown',
          frequency: freqMatch ? `${freqMatch[1]} MHz` : 'unknown',
          linkSpeed: speedMatch ? `${speedMatch[1]} Mbps` : 'unknown',
        }, null, 2);
      }

      case 'display_info': {
        const wm = await exec('wm size');
        const density = await exec('wm density');
        const refresh = await exec('dumpsys display | grep -i "refreshRate\\|fps" | head -5');
        return JSON.stringify({
          resolution: wm,
          density: density,
          refreshInfo: refresh,
        }, null, 2);
      }

      case 'running_apps': {
        const raw = await exec('dumpsys activity activities | grep -E "topResumedActivity|mResumedActivity|realActivity" | head -10');
        const procs = await exec('ps -A -o PID,NAME,%CPU,%MEM | head -20');
        return JSON.stringify({
          foregroundActivity: raw,
          processes: procs,
        }, null, 2);
      }

      case 'wake_locks': {
        const raw = await exec('dumpsys power | grep -A20 "Wake Locks"');
        return JSON.stringify({ wakeLocks: raw }, null, 2);
      }

      case 'network_usage': {
        const raw = await exec('dumpsys netstats --uid | head -60');
        return JSON.stringify({ networkStats: raw }, null, 2);
      }

      case 'battery_drain': {
        const raw = await exec('dumpsys batterystats | grep -A2 "Estimated power use" | head -20');
        return JSON.stringify({ batteryDrain: raw }, null, 2);
      }

      default:
        return `Unknown system intelligence query: ${args.query}`;
    }
  } catch (e: any) {
    return `System intelligence error: ${e.message}`;
  }
};
