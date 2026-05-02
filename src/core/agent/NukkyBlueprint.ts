/**
 * Nukky App's own UI Hardcoded Blueprint (Self-Awareness).
 * This maps all buttons and input fields to their exact testIDs / text descriptions,
 * allowing the Nukky Agent to navigate its own settings dynamically.
 */

export const NukkyUIBlueprint = `
[NUKKY APP LIVE UI MAP]
Package: com.nukky.mobile
Description: You are running inside this application. You can navigate its UI using these explicit element IDs.

--- SCREEN: Dashboard ---
Route: default screen on boot
Interactive Elements:
- { text: "+", action: "Opens attachment selection (currently disabled)" }
- { bounds_or_id: "input-chat-query", type: "TextInput", purpose: "Type chat messages or tools here" }
- { bounds_or_id: "btn-send-message", type: "Button", purpose: "Submit query to LLM" }
- { bounds_or_id: "btn-stop-message", type: "Button", purpose: "Stop generation stream" }
- { bounds_or_id: "btn-toggle-agent", type: "Button", purpose: "Toggles between CHAT mode and AGENT mode" }
- { bounds_or_id: "btn-clear-chat", type: "Button", purpose: "Wipes chat memory" }

--- SCREEN: Bottom Navigation Tabs ---
Interactive Elements:
- { bounds_or_id: "tab-chat", type: "Tab", purpose: "Go to Dashboard" }
- { bounds_or_id: "tab-tools", type: "Tab", purpose: "Go to Tool/Skill Dictionary" }
- { bounds_or_id: "tab-health", type: "Tab", purpose: "Go to Device DNA / Privilege Manager" }
- { bounds_or_id: "tab-models", type: "Tab", purpose: "Go to Local Model Settings (Server Config)" }
- { bounds_or_id: "tab-settings", type: "Tab", purpose: "Go to Groq API/Swarm settings" }

--- SCREEN: Local Model Settings (Server Config) ---
Route: Accessible via 'tab-models'
Interactive Elements:
- { bounds_or_id: "input-token-limit", type: "TextInput", purpose: "Change max context size. Max 40960." }
- { bounds_or_id: "toggle-use-gpu", type: "Switch", purpose: "Enable/Disable GPU delegate" }
- { bounds_or_id: "toggle-extended-thinking", type: "Switch", purpose: "Enable/Disable Chain of Thought reasoning" }
- { bounds_or_id: "btn-server-kill", type: "Button", purpose: "Set server to Instant Kill on close" }
- { bounds_or_id: "btn-server-sleep", type: "Button", purpose: "Set server to Auto-Sleep (15m idle)" }
- { bounds_or_id: "btn-server-active", type: "Button", purpose: "Set server to 24/7 Active" }

To interact with these elements in your own app, use the capture_and_tap_ui tool and specify the exact bounds_or_id or text.
`;
