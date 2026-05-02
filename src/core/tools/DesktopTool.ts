import { NativeModules } from 'react-native';

const { WebSocketModule } = NativeModules;

export const DesktopToolSchema = {
  type: "function",
  function: {
    name: "delegate_task_to_mac",
    description: "Bridges the mobile gap. If a task requires heavy compilation, npm commands, mac apps, or git repo commits, send a TaskSheet to Nukky Lapy.",
    parameters: {
      type: "object",
      properties: {
        taskName: { type: "string", description: "Short title of the task" },
        taskDescription: { type: "string", description: "Detailed string of what the Desktop agent should execute autonomously" },
        targetSkill: { type: "string", description: "Optional named skill for the mac, e.g. 'openclaw-developer'" }
      },
      required: ["taskName", "taskDescription"]
    }
  }
};

export const executeDesktopTool = async (args: any): Promise<string> => {
  try {
    // We package the args into a JSON TaskSheet for the WebSocket
    const payload = {
      type: 'TASK_SHEET',
      id: `task_${Date.now()}`,
      metadata: {
        taskName: args.taskName,
        targetSkill: args.targetSkill,
        priority: 'high',
        source: 'NukkyMobile'
      },
      body: args.taskDescription
    };

    const strTaskSheet = JSON.stringify(payload);
    
    // Fire it over the websocket intent to Native Kotlin (A2AWebSocketClient)
    const submitted = await WebSocketModule.sendTaskSheet(strTaskSheet);
    
    if (submitted) {
       return `TaskSheet perfectly relayed via Desktop Tool to Mac. A2A transmission succeeded. ID: ${payload.id}`;
    } else {
       return `A2A Failure: The Mac daemon (Nukky Lapy) is disconnected or Tailscale is down. Task dropped.`;
    }
  } catch (e: any) {
    return `Desktop WS error: ${e.message}`;
  }
};
