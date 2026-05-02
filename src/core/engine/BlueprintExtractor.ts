/**
 * BlueprintExtractor — On-Device APK Static Analysis Orchestrator
 *
 * Uses the Kotlin BlueprintModule (via apk-parser) to extract
 * full UI blueprints from installed apps entirely on-device.
 * No external server, no network, no Python.
 */

import NativeBlueprint, { BlueprintResult } from '../../modules/NativeBlueprint';
import { AppBlueprintDB, AppBlueprint } from './AppBlueprintDB';

class BlueprintExtractorService {

  /**
   * Extract a full static blueprint for an installed app.
   * Returns the blueprint ready for saving to AppBlueprintDB.
   */
  public async extract(
    packageName: string,
    appLabel: string,
    onUpdate: (msg: string) => void
  ): Promise<AppBlueprint | null> {
    try {
      // 1. Detect framework first
      onUpdate('Detecting app framework...');
      const framework = await NativeBlueprint.detectFramework(packageName);

      if (framework !== 'NATIVE') {
        onUpdate(`⚠️ ${framework} detected. Static extraction not available.`);
        return null; // Signal to caller to use fallback
      }

      // 2. Run full extraction
      onUpdate(`Extracting blueprint from ${appLabel} APK binary...`);
      const result: BlueprintResult = await NativeBlueprint.extractBlueprint(packageName);

      if (result.meta.status !== 'SUCCESS') {
        onUpdate(`❌ Extraction failed: ${result.meta.status}`);
        return null;
      }

      // 3. Build AppBlueprint
      const layoutCount = result.meta.layoutsProcessed;
      const activityCount = result.routes?.activities?.length || 0;

      const blueprint: AppBlueprint = {
        packageName,
        appLabel,
        version: 2, // V2 = static extraction schema
        lastProfiledAt: Date.now(),
        screens: [], // Will be populated by live capture if needed
        routes: result.routes,
        ui_dictionary: result.ui_dictionary,
      };

      onUpdate(`✅ Blueprint extracted: ${activityCount} activities, ${layoutCount} UI layouts mapped`);
      return blueprint;

    } catch (e: any) {
      onUpdate(`❌ Extraction error: ${e.message}`);
      console.error('[BlueprintExtractor] Error:', e);
      return null;
    }
  }

  /**
   * Detect frameworks for all installed apps at once.
   * Returns a map of packageName -> framework type.
   */
  public async batchDetect(): Promise<Record<string, string>> {
    try {
      return await NativeBlueprint.batchDetectFrameworks();
    } catch (e) {
      console.error('[BlueprintExtractor] Batch detect failed:', e);
      return {};
    }
  }
}

export const BlueprintExtractor = new BlueprintExtractorService();
