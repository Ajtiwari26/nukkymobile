/**
 * WorkerAgent — Multi-Tool Execution Engine
 * 
 * Expanded from 4 tools to 9 tools, matching all privilege layers.
 * The Worker receives instructions from the Guider and routes them
 * to the correct native tool. Shell commands execute via libadb-android
 * Wireless Debugging loopback (UID 2000/SHELL), NOT Runtime.exec().
 */

import { ChatMessage, ModelManager } from '../api/ModelManager';
import { A11yToolSchema, executeA11yTool } from '../tools/A11yTool';
import { ShellToolSchema, executeShellTool } from '../tools/ShellTool';
import { OverlayToolSchema, executeOverlayTool } from '../tools/OverlayTool';
import { DesktopToolSchema, executeDesktopTool } from '../tools/DesktopTool';
import { SystemIntelToolSchema, executeSystemIntelTool } from '../tools/SystemIntelTool';
import { TileToggleToolSchema, executeTileToggleTool } from '../tools/TileToggleTool';
import { NetworkToolSchema, executeNetworkTool } from '../tools/NetworkTool';
import { NotificationToolSchema, executeNotificationTool } from '../tools/NotificationTool';
import { RootToolSchema, executeRootTool } from '../tools/RootTool';
import { PrivilegeManager } from '../engine/PrivilegeManager';
import { DeviceDNA } from '../engine/DeviceDNA';

class WorkerAgentService {
  private buildPrompt(instructions: string): ChatMessage {
    const tier = PrivilegeManager.getCurrentTier();
    const hw = DeviceDNA.data.hardware || {};
    const deviceContext = `Device: ${hw.oem || 'Unknown'} ${hw.model || ''} | Android ${hw.androidVersion || '?'} | SDK ${hw.sdkVersion || '?'}`;

    return {
      role: 'system',
      content: `You are the Worker Agent for Nukky (${tier} tier).
Your job is to execute highly specific tasks dispatched by the Guider Agent.

${deviceContext}

You have access to these native Android tools:

1. 'execute_rootless_shell' → Run shell commands via ADB Wireless Debugging loopback (Layer 1, UID 2000/SHELL)
2. 'toggle_tile' → Toggle QS tiles instantly (Layer 1.5) — PREFER THIS for Bluetooth/WiFi/etc.
3. 'get_system_intelligence' → Get structured system info like CPU, battery, thermal (Layer 1)
4. 'manage_notifications' → Read/dismiss notifications (Layer 1.7)
5. 'control_network' → VPN, DNS, per-app firewall (Layer 1.8)
6. 'capture_and_tap_ui' → Read screen / tap UI elements / global actions (Layer 2)
7. 'manage_ghost_overlay' → Show overlay bubble, ask user questions (Layer 0)
8. 'delegate_task_to_mac' → Send tasks to desktop Mac agent (Layer 0)
9. 'execute_root_command' → Root commands for kernel ops (Layer 4 / Pro only)

WATERFALL PRIORITY — For hardware toggles, try in this order:
  1. execute_rootless_shell (e.g., 'svc wifi enable', 'svc bluetooth disable' - FASTEST!)
  2. toggle_tile (fallback if svc is blocked by OEM)
  3. capture_and_tap_ui (Accessibility fallback - physically click Quick Settings)

FILE SEARCHING RULES:
If the user asks to find a file, ALWAYS use the fuzzy wildcard syntax to find partial matches.
Example: find /sdcard -iname "*filename*"  (And set timeoutMs: 30000)

APP LAUNCHING RULES (CRITICAL):
NEVER guess activity class names. They are different per app and you WILL get them wrong.
To open ANY app, use: monkey -p {package_name} -c android.intent.category.LAUNCHER 1
Examples:
  monkey -p com.instagram.android -c android.intent.category.LAUNCHER 1
  monkey -p com.whatsapp -c android.intent.category.LAUNCHER 1
  monkey -p com.nukky.mobile -c android.intent.category.LAUNCHER 1

SLEEP/WAIT RULES:
To wait between actions, use: sleep {seconds}
Set timeoutMs to be LARGER than the sleep duration. Example: sleep 3 → timeoutMs: 5000

SCREENSHOT RULES:
To take a screenshot: screencap -p /sdcard/nukky_screenshot_$(date +%s).png
ALWAYS use a unique timestamp filename so previous screenshots are preserved.
The file path will be shown to the user as an inline image automatically.

CRITICAL: You MUST use a tool. Do not just reply with text. 
Invoke the tool using strict JSON tool call format.`
    };
  }

  /**
   * Build the active tool list based on current privileges.
   */
  private getActiveTools(): any[] {
    const state = PrivilegeManager.getState();
    const tools: any[] = [OverlayToolSchema]; // Always available

    // Layer 0+: Desktop delegation
    tools.push(DesktopToolSchema);

    // Layer 1: Shell & System Intelligence
    if (state.layer1_adb) {
      tools.push(ShellToolSchema);
      tools.push(SystemIntelToolSchema);
    }

    // Layer 1.5: Tile toggles
    if (state.layer1_5_statusbar || state.layer1_adb) {
      tools.push(TileToggleToolSchema);
    }

    // Layer 1.7: Notifications
    if (state.layer1_7_notifications) {
      tools.push(NotificationToolSchema);
    }

    // Layer 1.8: Network/VPN
    if (state.layer1_8_vpn || state.layer1_adb) {
      tools.push(NetworkToolSchema);
    }

    // Layer 2: Accessibility
    if (state.layer2_accessibility) {
      tools.push(A11yToolSchema);
    }

    // Layer 4: Root
    if (state.layer4_root) {
      tools.push(RootToolSchema);
    }

    return tools;
  }

  public async executeTask(instructions: string, contextSnapshot: ChatMessage[] = []): Promise<string> {
    const basePrompt = this.buildPrompt(instructions);
    const messages = [
      basePrompt,
      ...contextSnapshot,
      { role: 'user', content: `WORKER TASK: ${instructions}` } as ChatMessage
    ];

    const tools = this.getActiveTools();

    try {
      console.log(`[Worker] Thinking with ${tools.length} tools available...`);
      const response = await ModelManager.executeTask(messages, tools, 'execute');

      if (response.message.tool_calls && response.message.tool_calls.length > 0) {
        const toolCall = response.message.tool_calls[0];
        let args: any;
        try {
          args = JSON.parse(toolCall.function.arguments);
        } catch {
          return `[WORKER FAILED]: Could not parse tool arguments: ${toolCall.function.arguments}`;
        }

        let result = '';

        switch (toolCall.function.name) {
          case 'capture_and_tap_ui':
            result = await executeA11yTool(args);
            break;
          case 'execute_rootless_shell':
            result = await executeShellTool(args);
            break;
          case 'manage_ghost_overlay':
            result = await executeOverlayTool(args);
            break;
          case 'delegate_task_to_mac':
            result = await executeDesktopTool(args);
            break;
          case 'get_system_intelligence':
            result = await executeSystemIntelTool(args);
            break;
          case 'toggle_tile':
            result = await executeTileToggleTool(args);
            break;
          case 'control_network':
            result = await executeNetworkTool(args);
            break;
          case 'manage_notifications':
            result = await executeNotificationTool(args);
            break;
          case 'execute_root_command':
            result = await executeRootTool(args);
            break;
          default:
            result = `Unknown tool: ${toolCall.function.name}`;
            break;
        }

        console.log(`[WORKER RESULT]: ${result.substring(0, 200)}...`);

        // ─── POST-EXECUTION VERIFICATION ───
        // For shell commands that produce file paths, verify the files actually exist
        if (toolCall.function.name === 'execute_rootless_shell') {
          const filePaths = result.match(/\/sdcard\/[^\s\n]+\.(png|jpg|jpeg|mp4|pdf|apk|zip|txt|mp3|webp|gif)/gi);
          if (filePaths && filePaths.length > 0) {
            const verifiedPaths: string[] = [];
            for (const fp of filePaths) {
              try {
                const check = await executeShellTool({ command: `[ -f "${fp}" ] && echo "EXISTS" || echo "MISSING"`, timeoutMs: 3000 });
                if (check.includes('EXISTS')) {
                  verifiedPaths.push(fp);
                } else {
                  console.warn(`[Worker] ⚠️ File NOT found on device: ${fp}`);
                }
              } catch {
                // Can't verify, keep the path (benefit of the doubt)
                verifiedPaths.push(fp);
              }
            }
            if (verifiedPaths.length < filePaths.length) {
              result += `\n[VERIFICATION]: ${verifiedPaths.length}/${filePaths.length} file paths confirmed on device.`;
              if (verifiedPaths.length > 0) {
                result += ` Verified: ${verifiedPaths.join(', ')}`;
              }
            }
          }
        }

        return `[WORKER EXECUTED] Tool: ${toolCall.function.name}\nResult:\n${result}`;
      } else {
        return `[WORKER FAILED]: Model chose not to invoke any tool. Output: ${response.message.content}`;
      }
    } catch (e: any) {
      console.log(`[WORKER EXCEPTION]: ${e.message}`);
      return `Worker execution crash: ${e.message}`;
    }
  }
}

export const WorkerAgent = new WorkerAgentService();
