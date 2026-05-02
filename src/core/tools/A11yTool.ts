/**
 * A11yTool — Enhanced Accessibility Engine
 * 
 * Provides the AI with:
 * - Eyes: Read the full UI node tree of ANY screen
 * - Hands: Tap any button, type text, swipe
 * - Global Actions: Quick Settings, Power Dialog, Home, Back, Recents, Notifications
 * - Navigation: Deep-link to Settings pages and navigate through them
 * 
 * This is Layer 2 — the universal fallback when shell commands can't do it.
 */

import { NativeModules } from 'react-native';

const { NukkyAccessibility } = NativeModules;

export const A11yToolSchema = {
  type: "function",
  function: {
    name: "capture_and_tap_ui",
    description: `Interact with the device's UI using the Accessibility Service.
Actions:
  - capture: Read the full UI node tree (all buttons, text, positions on screen)
  - findAndTap: Find a UI element by its visible text and tap it
  - tapCoords: Tap at exact x,y coordinates
  - swipe: Swipe between two points
  - getForegroundApp: Identify which app is currently visible on the screen
  - globalAction: Execute a system-level action (QUICK_SETTINGS, POWER_DIALOG, HOME, BACK, RECENTS, NOTIFICATIONS, LOCK_SCREEN)
  - setText: Set text in the currently focused text field
  - scrollForward: Scroll down in the current scrollable view
  - scrollBackward: Scroll up in the current scrollable view`,
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["capture", "findAndTap", "tapCoords", "swipe", "getForegroundApp", "globalAction", "setText", "scrollForward", "scrollBackward"]
        },
        text: { type: "string", description: "Target text for findAndTap, or text content for setText" },
        x: { type: "number", description: "X coordinate for tapCoords/swipe start" },
        y: { type: "number", description: "Y coordinate for tapCoords/swipe start" },
        x2: { type: "number", description: "End X coord for swipe action" },
        y2: { type: "number", description: "End Y coord for swipe action" },
        duration: { type: "number", description: "Duration in ms for swipe (default 500)" },
        globalActionName: {
          type: "string",
          enum: ["QUICK_SETTINGS", "POWER_DIALOG", "HOME", "BACK", "RECENTS", "NOTIFICATIONS", "LOCK_SCREEN"],
          description: "The global action to execute"
        }
      },
      required: ["action"]
    }
  }
};

// Map human-readable global action names to Android AccessibilityService constants
const GLOBAL_ACTION_MAP: Record<string, number> = {
  'HOME': 2,              // GLOBAL_ACTION_HOME
  'BACK': 1,              // GLOBAL_ACTION_BACK
  'RECENTS': 3,           // GLOBAL_ACTION_RECENTS
  'NOTIFICATIONS': 4,     // GLOBAL_ACTION_NOTIFICATIONS
  'QUICK_SETTINGS': 5,    // GLOBAL_ACTION_QUICK_SETTINGS
  'POWER_DIALOG': 6,      // GLOBAL_ACTION_POWER_DIALOG
  'LOCK_SCREEN': 8,       // GLOBAL_ACTION_LOCK_SCREEN (API 28+)
};

export const executeA11yTool = async (args: any): Promise<string> => {
  if (!NukkyAccessibility) {
    return '❌ Accessibility Service not available. Nukky\'s Accessibility Service may not be enabled. ' +
           'The user needs to enable it in Settings → Accessibility → Nukky Assistant.';
  }

  try {
    switch (args.action) {
      case 'capture': {
        const treeJson = await NukkyAccessibility.captureScreen();
        if (!treeJson || treeJson === '[]') {
          return '[UI CAPTURE]: Screen is empty or Accessibility cannot read it (possibly a secure screen like banking app).';
        }
        return `[UI CAPTURE DUMP]:\n${treeJson}`;
      }

      case 'findAndTap': {
        const tapText = args.text || args.target;
        if (!tapText) {
          return '❌ Missing "text" or "target" parameter for findAndTap action.';
        }
        const tapped = await NukkyAccessibility.findAndTap(tapText, 1);
        return tapped
          ? `✅ Successfully tapped UI element containing text: "${tapText}"`
          : `❌ Failed to find UI element with text: "${tapText}". Try capturing the screen first to see available elements.`;
      }

      case 'tapCoords': {
        if (args.x === undefined || args.y === undefined) {
          return '❌ Missing x and/or y coordinates for tapCoords action.';
        }
        const tappedCoord = await NukkyAccessibility.tap(args.x, args.y);
        return tappedCoord
          ? `✅ Successfully tapped coordinates [x:${args.x}, y:${args.y}]`
          : `❌ Failed to tap coordinates [x:${args.x}, y:${args.y}]`;
      }

      case 'swipe': {
        if (args.x === undefined || args.y === undefined || args.x2 === undefined || args.y2 === undefined) {
          return '❌ Missing coordinates for swipe. Need x, y, x2, y2.';
        }
        const swiped = await NukkyAccessibility.swipe(args.x, args.y, args.x2, args.y2, args.duration || 500);
        return swiped
          ? `✅ Swiped from [${args.x},${args.y}] to [${args.x2},${args.y2}]`
          : `❌ Swipe failed.`;
      }

      case 'getForegroundApp': {
        const pkg = await NukkyAccessibility.getCurrentForegroundApp();
        return `[FOREGROUND APP]: ${pkg}`;
      }

      case 'globalAction': {
        const actionName = args.globalActionName || args.target;
        if (!actionName) {
          return `❌ Missing globalActionName or target. Available: ${Object.keys(GLOBAL_ACTION_MAP).join(', ')}`;
        }
        // Map common target values to action names
        const normalizedAction = actionName.replace('GLOBAL_ACTION_', '');
        const actionId = GLOBAL_ACTION_MAP[normalizedAction] ?? GLOBAL_ACTION_MAP[actionName];
        if (actionId === undefined) {
          return `❌ Unknown global action: "${actionName}". Available: ${Object.keys(GLOBAL_ACTION_MAP).join(', ')}`;
        }
        const performed = await NukkyAccessibility.performGlobalAction(actionId);
        return performed
          ? `✅ Executed global action: ${actionName}`
          : `❌ Failed to execute global action: ${actionName}`;
      }

      case 'scroll': {
        const direction = args.target || args.text || 'down';
        if (direction.toLowerCase().includes('up') || direction.toLowerCase().includes('backward')) {
          const scrolled = await NukkyAccessibility.scrollBackward();
          return scrolled ? '✅ Scrolled backward/up.' : '❌ No scrollable view found.';
        } else {
          const scrolled = await NukkyAccessibility.scrollForward();
          return scrolled ? '✅ Scrolled forward/down.' : '❌ No scrollable view found.';
        }
      }

      case 'setText': {
        if (!args.text) {
          return '❌ Missing "text" parameter for setText action.';
        }
        const textSet = await NukkyAccessibility.setTextInFocused(args.text);
        return textSet
          ? `✅ Set text in focused field: "${args.text}"`
          : `❌ Failed to set text. No focused text field found.`;
      }

      case 'scrollForward': {
        const scrolled = await NukkyAccessibility.scrollForward();
        return scrolled ? '✅ Scrolled forward/down.' : '❌ No scrollable view found.';
      }

      case 'scrollBackward': {
        const scrolled = await NukkyAccessibility.scrollBackward();
        return scrolled ? '✅ Scrolled backward/up.' : '❌ No scrollable view found.';
      }

      default:
        return `Unknown A11y action: ${args.action}. Available: capture, findAndTap, tapCoords, swipe, globalAction, setText, scrollForward, scrollBackward`;
    }
  } catch (e: any) {
    return `❌ Accessibility execution failed: ${e.message}`;
  }
};
