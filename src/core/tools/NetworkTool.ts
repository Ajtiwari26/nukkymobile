/**
 * NetworkTool — System-Wide Network Control via Local VPN
 * 
 * Controls the NukkyVpnService for:
 * - System-wide ad blocking (DNS blocklist)
 * - Per-app internet firewall (block by package name)
 * - Custom DNS (Cloudflare, Google, AdGuard, etc.)
 */

import { NativeModules } from 'react-native';

const { NukkyVpn } = NativeModules;

export const NetworkToolSchema = {
  type: "function",
  function: {
    name: "control_network",
    description: "Control the device's network via Nukky's local VPN. Actions: enable_vpn (start VPN with ad blocking), disable_vpn (stop VPN), set_dns (change DNS server), block_app (block an app from internet), unblock_app (restore internet for an app), status (check VPN status).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["enable_vpn", "disable_vpn", "set_dns", "block_app", "unblock_app", "status"],
          description: "The network control action to perform"
        },
        dnsAddress: {
          type: "string",
          description: "DNS server address for set_dns (e.g., '1.1.1.1', '8.8.8.8', '9.9.9.9')"
        },
        packageName: {
          type: "string",
          description: "Package name of the app to block/unblock"
        }
      },
      required: ["action"]
    }
  }
};

export const executeNetworkTool = async (args: any): Promise<string> => {
  if (!NukkyVpn) {
    return '❌ NukkyVpn native module not available. The VPN service is not loaded.';
  }

  try {
    switch (args.action) {
      case 'enable_vpn': {
        const started = await NukkyVpn.startVpn();
        if (started) {
          return '✅ Nukky VPN activated. Ad blocking and DNS filtering are now active system-wide. All device traffic is flowing through the local firewall.';
        }
        return '⚠️ VPN failed to start. The user may need to approve the VPN connection dialog.';
      }

      case 'disable_vpn': {
        await NukkyVpn.stopVpn();
        return '✅ Nukky VPN deactivated. Normal network routing restored.';
      }

      case 'set_dns': {
        if (!args.dnsAddress) {
          return '❌ Missing dnsAddress parameter. Provide a DNS server (e.g., "1.1.1.1").';
        }
        await NukkyVpn.setDns(args.dnsAddress);
        return `✅ DNS changed to ${args.dnsAddress}. All DNS queries now routed through this server.`;
      }

      case 'block_app': {
        if (!args.packageName) {
          return '❌ Missing packageName parameter.';
        }
        await NukkyVpn.blockApp(args.packageName);
        return `✅ Blocked internet access for ${args.packageName}. The app cannot send or receive any network data.`;
      }

      case 'unblock_app': {
        if (!args.packageName) {
          return '❌ Missing packageName parameter.';
        }
        await NukkyVpn.unblockApp(args.packageName);
        return `✅ Restored internet access for ${args.packageName}.`;
      }

      case 'status': {
        const isRunning = await NukkyVpn.isRunning();
        const blockedApps = await NukkyVpn.getBlockedApps();
        const dns = await NukkyVpn.getCurrentDns();
        return JSON.stringify({
          vpnActive: isRunning,
          dns: dns,
          blockedApps: blockedApps,
          adBlockingEnabled: isRunning,
        }, null, 2);
      }

      default:
        return `Unknown network action: ${args.action}`;
    }
  } catch (e: any) {
    return `Network control error: ${e.message}`;
  }
};
