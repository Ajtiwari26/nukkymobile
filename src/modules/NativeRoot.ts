import { NativeModules } from 'react-native';

const { NukkyRoot } = NativeModules;

export default {
    /**
     * Attempts to run `su -c id` to verify root status.
     */
    checkRootAccess: (): Promise<boolean> => {
        return NukkyRoot.checkRootAccess();
    },

    /**
     * Executes a command as root using `su`.
     */
    executeRootCommand: (command: string): Promise<string> => {
        return NukkyRoot.executeRootCommand(command);
    }
};
