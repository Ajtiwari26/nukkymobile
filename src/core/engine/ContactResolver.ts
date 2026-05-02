/**
 * ContactResolver — Name → Phone Number Resolution (Zero LLM)
 * 
 * Converts contact names to phone numbers for deep links.
 * "John" → "+919876543210" → whatsapp://send?phone=919876543210
 * 
 * Dual resolution:
 *   1. ADB shell `content query` (fast, works on ~80% of devices)
 *   2. Native Kotlin module fallback (works on 100% of devices)
 *      Some OEMs (MIUI, EMUI) block shell content queries.
 */

import { executeShellTool } from '../tools/ShellTool';
import { NativeModules } from 'react-native';

const { NukkyContactResolver: NativeContactResolver } = NativeModules;

class ContactResolverService {

  /**
   * Resolve a contact name to a phone number.
   * Tries ADB shell first, then native Kotlin fallback.
   * 
   * @param name - Contact name or partial name ("John", "Mom", "Ravi Shukla")
   * @returns Phone number in international format, or null if not found
   */
  public async resolve(name: string): Promise<string | null> {
    if (!name || name.trim().length === 0) return null;

    const cleanName = name.trim();
    console.log(`[ContactResolver] Resolving: "${cleanName}"`);

    // If the input already looks like a phone number, return it as-is
    if (this.isPhoneNumber(cleanName)) {
      console.log(`[ContactResolver] Input is already a phone number: ${cleanName}`);
      return this.normalizeNumber(cleanName);
    }

    // Method 1: ADB shell content query
    const shellResult = await this.resolveViaShell(cleanName);
    if (shellResult) {
      console.log(`[ContactResolver] Shell resolved: "${cleanName}" → ${shellResult}`);
      return shellResult;
    }

    // Method 2: Native Kotlin ContactsContract
    const nativeResult = await this.resolveViaNative(cleanName);
    if (nativeResult) {
      console.log(`[ContactResolver] Native resolved: "${cleanName}" → ${nativeResult}`);
      return nativeResult;
    }

    console.warn(`[ContactResolver] Failed to resolve: "${cleanName}"`);
    return null;
  }

  /**
   * Method 1: ADB shell content query.
   * Fast and requires no extra permissions beyond ADB.
   * May fail on MIUI, EMUI, and some security-hardened OEMs.
   */
  private async resolveViaShell(name: string): Promise<string | null> {
    try {
      // Escape single quotes in name for SQL LIKE query
      const safeName = name.replace(/'/g, "''");

      const result = await executeShellTool({
        command: `content query --uri content://com.android.contacts/data ` +
                 `--projection "data1" ` +
                 `--where "mimetype='vnd.android.cursor.item/phone_v2' ` +
                 `AND display_name LIKE '%${safeName}%'" ` +
                 `--sort "last_time_contacted DESC" ` +
                 `--limit 1`,
        timeoutMs: 3000,
      });

      if (!result || result.includes('❌') || result.includes('Error')) {
        return null;
      }

      // Parse result: "Row: 0 data1=+919876543210"
      const match = result.match(/data1=([+\d\s\-()]+)/);
      if (match) {
        return this.normalizeNumber(match[1]);
      }

      return null;
    } catch (e: any) {
      console.warn(`[ContactResolver] Shell query failed: ${e.message}`);
      return null;
    }
  }

  /**
   * Method 2: Native Kotlin ContactsContract query.
   * Works on ALL devices. Needs READ_CONTACTS permission
   * (self-grantable via ADB: pm grant com.nukky.mobile android.permission.READ_CONTACTS).
   */
  private async resolveViaNative(name: string): Promise<string | null> {
    if (!NativeContactResolver) {
      console.warn('[ContactResolver] Native module not available');
      return null;
    }

    try {
      const number = await NativeContactResolver.resolveContact(name);
      if (number && typeof number === 'string' && number.length > 0) {
        return this.normalizeNumber(number);
      }
      return null;
    } catch (e: any) {
      console.warn(`[ContactResolver] Native query failed: ${e.message}`);
      return null;
    }
  }

  /**
   * Check if a string already looks like a phone number.
   */
  private isPhoneNumber(input: string): boolean {
    // Matches strings that are mostly digits, possibly with +, -, (), spaces
    const stripped = input.replace(/[\s\-()]/g, '');
    return /^\+?\d{7,15}$/.test(stripped);
  }

  /**
   * Normalize a phone number to international format.
   * Strips spaces, dashes, parens. Keeps leading +.
   */
  private normalizeNumber(number: string): string {
    return number.replace(/[\s\-()]/g, '').trim();
  }
}

export const ContactResolver = new ContactResolverService();
