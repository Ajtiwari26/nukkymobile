import { NativeModules } from 'react-native';

const { OverlayModule } = NativeModules;

export const OverlayToolSchema = {
  type: "function",
  function: {
    name: "manage_ghost_overlay",
    description: "Controls the Ghost Bubble overlay to interact with the human user visually without leaving the background.",
    parameters: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["show", "hide", "setState", "askPermission"]
        },
        state: { 
          type: "string", 
          description: "The animation state ('idle', 'thinking', 'executing', 'warning') for setState action" 
        },
        message: {
          type: "string",
          description: "The prompt to show the user if askPermission is used."
        }
      },
      required: ["action"]
    }
  }
};

export const executeOverlayTool = async (args: any): Promise<string> => {
  try {
    switch(args.action) {
      case 'show':
        await OverlayModule.showBubble();
        return 'Ghost bubble overlay shown actively.';
      case 'hide':
        await OverlayModule.hideBubble();
        return 'Ghost bubble overlay hidden.';
      case 'setState':
        if (args.state) {
           await OverlayModule.setBubbleState(args.state);
        }
        return `Ghost bubble set to state: ${args.state}`;
      case 'askPermission':
        // A real implementation would trigger a custom intent to pop up the dialog in the overlay
        await OverlayModule.setBubbleState('warning');
        return `PA triggered an asking prompt: "${args.message}" (Waiting implementation of Overlay Dialog logic)`;
      default:
        return 'Unknown Overlay action.';
    }
  } catch (e: any) {
    return `Overlay error: ${e.message}`;
  }
};
