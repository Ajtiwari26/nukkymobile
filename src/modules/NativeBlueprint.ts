/**
 * NativeBlueprint — On-Device APK Static Analysis
 *
 * Uses the apk-parser Java library (via Kotlin) to crack open APK binaries
 * and extract the full UI blueprint without any external server.
 *
 * Capabilities:
 *   - detectFramework: Identifies if an app is Native/Flutter/RN/Unity
 *   - extractBlueprint: Full static analysis (activities, deep links, layouts, strings)
 *   - batchDetectFrameworks: Detect all installed apps at once
 */
import { NativeModules } from 'react-native';

export interface BlueprintResult {
  packageName: string;
  versionName: string;
  versionCode: string;
  routes: {
    activities: { name: string; deepLinks: string[] }[];
  };
  ui_dictionary: Record<string, { type: string; id: string; text: string; isClickable: boolean }[]>;
  meta: {
    status: string;
    layoutsProcessed: number;
    totalEntries: number;
  };
}

interface BlueprintModule {
  detectFramework(packageName: string): Promise<string>;
  extractBlueprint(packageName: string): Promise<BlueprintResult>;
  batchDetectFrameworks(): Promise<Record<string, string>>;
}

const { NukkyBlueprint } = NativeModules;
export default NukkyBlueprint as BlueprintModule;
