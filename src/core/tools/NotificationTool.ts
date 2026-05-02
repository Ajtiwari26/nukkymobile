/**
 * NotificationTool — Read & Manage Notifications via NotificationListenerService
 * 
 * Gives the AI "ears" — it can read all notifications from all apps,
 * dismiss specific ones, and review history for proactive responses.
 */

import { NativeModules } from 'react-native';

const { NukkyNotifications } = NativeModules;

export const NotificationToolSchema = {
  type: "function",
  function: {
    name: "manage_notifications",
    description: "Read and manage device notifications. Actions: get_recent (last 20 notifications), dismiss (dismiss by key), get_history (stored history), get_active_count (number of active notifications).",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get_recent", "dismiss", "get_history", "get_active_count"],
          description: "The notification action to perform"
        },
        notificationKey: {
          type: "string",
          description: "The notification key to dismiss (returned from get_recent)"
        }
      },
      required: ["action"]
    }
  }
};

export const executeNotificationTool = async (args: any): Promise<string> => {
  if (!NukkyNotifications) {
    return '❌ NukkyNotifications native module not available. Notification Listener service may not be enabled.';
  }

  try {
    switch (args.action) {
      case 'get_recent': {
        const notifications = await NukkyNotifications.getRecent(20);
        if (!notifications || notifications.length === 0) {
          return 'No recent notifications found.';
        }
        // Format for the AI
        const formatted = notifications.map((n: any, i: number) => ({
          index: i + 1,
          app: n.packageName,
          title: n.title,
          body: n.body,
          time: n.timestamp,
          key: n.key,
        }));
        return JSON.stringify(formatted, null, 2);
      }

      case 'dismiss': {
        if (!args.notificationKey) {
          return '❌ Missing notificationKey parameter.';
        }
        const dismissed = await NukkyNotifications.dismiss(args.notificationKey);
        return dismissed
          ? `✅ Dismissed notification: ${args.notificationKey}`
          : `⚠️ Failed to dismiss notification: ${args.notificationKey}`;
      }

      case 'get_history': {
        const history = await NukkyNotifications.getHistory(50);
        if (!history || history.length === 0) {
          return 'No notification history available.';
        }
        const formatted = history.map((n: any) => ({
          app: n.packageName,
          title: n.title,
          body: n.body?.substring(0, 100),
          time: n.timestamp,
        }));
        return JSON.stringify(formatted, null, 2);
      }

      case 'get_active_count': {
        const count = await NukkyNotifications.getActiveCount();
        return `Active notifications: ${count}`;
      }

      default:
        return `Unknown notification action: ${args.action}`;
    }
  } catch (e: any) {
    return `Notification tool error: ${e.message}`;
  }
};
