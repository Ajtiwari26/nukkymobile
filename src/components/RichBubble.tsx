/**
 * RichBubble — Rich Content Chat Bubble Renderer
 *
 * Renders an array of ContentBlock[] as a chat message with:
 * - Text: Standard text rendering
 * - Image: Inline thumbnail with tap-to-fullscreen, tap-to-gallery
 * - Video: Styled card, tap opens in preferred player
 * - Link: Styled, tappable hyperlink
 * - File: Styled file card with icon, tap opens with system handler
 */

import React, { useState, useEffect } from 'react';
import {
  View, Text, Image, TouchableOpacity, StyleSheet,
  Linking, Modal, Dimensions, ActivityIndicator, LayoutAnimation, UIManager, Platform
} from 'react-native';

if (Platform.OS === 'android') {
  if (UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
  }
}

import { ContentBlock } from '../core/agent/TaskChain';
import NativeOverlay from '../modules/NativeOverlay';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Design tokens (same as App.tsx "Luminous Obsidian")
const C = {
  pri: '#00ffc2', priDim: '#00e1ab', priCont: '#00543e',
  on: '#dce4e1', onVar: '#b9cbc1',
  surfHi: '#232c29', outVar: '#3a4a43',
  err: '#ffb4ab',
};

interface RichBubbleProps {
  blocks: ContentBlock[];
  isUser: boolean;
}

// File extension → emoji icon map
const FILE_ICON: Record<string, string> = {
  pdf: '📕', doc: '📝', docx: '📝', txt: '📄',
  apk: '📦', zip: '📦', rar: '📦',
  mp3: '🎵', wav: '🎵', ogg: '🎵',
  default: '📎',
};

const getFileIcon = (name: string): string => {
  const ext = name.split('.').pop()?.toLowerCase() || '';
  return FILE_ICON[ext] || FILE_ICON.default;
};

/**
 * Resolves a /sdcard/ path to a cache path that React Native can load.
 * Uses the native copyToCache module.
 */
const MediaImage: React.FC<{ path: string; caption?: string; onTap: (cachePath: string) => void }> = ({ path, caption, onTap }) => {
  const [cachePath, setCachePath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cached = await NativeOverlay.copyToCache(path);
        if (!cancelled) setCachePath(cached);
      } catch (e) {
        console.warn('[RichBubble] Failed to copy to cache:', e);
        // Fallback: try direct file:// URI
        if (!cancelled) setCachePath(path);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [path]);

  if (loading) {
    return (
      <View style={[s.imageWrap, { justifyContent: 'center', alignItems: 'center', height: 100 }]}>
        <ActivityIndicator color={C.pri} />
        <Text style={{ color: C.onVar, fontSize: 11, marginTop: 8 }}>Loading image...</Text>
      </View>
    );
  }

  if (error || !cachePath) {
    return (
      <View style={[s.imageWrap, { justifyContent: 'center', alignItems: 'center', height: 80, padding: 12 }]}>
        <Text style={{ color: C.err, fontSize: 13 }}>⚠️ Image not found on device</Text>
        <Text style={{ color: C.onVar, fontSize: 10, marginTop: 4 }}>{path.split('/').pop()}</Text>
        <Text style={{ color: '#666', fontSize: 9, marginTop: 2 }}>The AI may have hallucinated this path</Text>
      </View>
    );
  }

  // Force Fresco to bypass cache for overwritten local files by appending a timestamp
  const imageUri = `file://${cachePath}?t=${Date.now()}`;

  return (
    <TouchableOpacity
      style={s.imageWrap}
      onPress={() => onTap(cachePath)}
      activeOpacity={0.85}
    >
      <Image
        source={{ uri: imageUri }}
        style={s.image}
        resizeMode="cover"
        onError={() => setError(true)}
      />
      {caption && (
        <Text style={s.caption}>{caption}</Text>
      )}
      <View style={s.imageBadge}>
        <Text style={{ fontSize: 10, color: C.on }}>TAP TO VIEW</Text>
      </View>
    </TouchableOpacity>
  );
};

const formatMath = (text: string): string => {
  let t = text
    .replace(/\\phi/gi, 'φ')
    .replace(/\\pi/gi, 'π')
    .replace(/\\theta/gi, 'θ')
    .replace(/\\epsilon_0/gi, 'ε₀')
    .replace(/\\epsilon/gi, 'ε')
    .replace(/\\int /g, '∫ ')
    .replace(/\\int/g, '∫ ')
    .replace(/\\sum/g, '∑ ')
    .replace(/\\infty/g, '∞')
    .replace(/\\cos/gi, 'cos')
    .replace(/\\sin/gi, 'sin')
    .replace(/\\tan/gi, 'tan')
    .replace(/\\vec\{([^}]+)\}/g, '$1⃗')
    .replace(/\\hat\{([^}]+)\}/g, '$1̂')
    .replace(/\\left\(/g, '(')
    .replace(/\\right\)/g, ')')
    .replace(/\\cdot/g, '·')
    .replace(/\\times/g, '×')
    .replace(/\\approx/g, '≈')
    .replace(/\\neq/g, '≠')
    .replace(/\^2/g, '²')
    .replace(/\^3/g, '³')
    .replace(/_0/g, '₀')
    .replace(/_1/g, '₁')
    .replace(/_2/g, '₂')
    .replace(/_z/g, 'z')
    .replace(/\\,/g, ' ')
    .replace(/\\ /g, ' ');

  // Replace \sqrt{...} with √(...)
  let changed = true;
  while (changed) {
    changed = false;
    const match = t.match(/\\sqrt\{/);
    if (match && match.index !== undefined) {
      let openBrackets = 1;
      let endIndex = -1;
      for (let i = match.index + 6; i < t.length; i++) {
        if (t[i] === '{') openBrackets++;
        if (t[i] === '}') openBrackets--;
        if (openBrackets === 0) { endIndex = i; break; }
      }
      if (endIndex !== -1) {
        const inner = t.substring(match.index + 6, endIndex);
        t = t.substring(0, match.index) + '√(' + inner + ')' + t.substring(endIndex + 1);
        changed = true;
      } else {
        t = t.replace(/\\sqrt\{/, '√(');
      }
    }
  }

  // Replace \frac{...}{...} with (...) / (...)
  changed = true;
  while (changed) {
    changed = false;
    const match = t.match(/\\frac\{/);
    if (match && match.index !== undefined) {
      let openBrackets = 1;
      let midIndex = -1;
      for (let i = match.index + 6; i < t.length; i++) {
        if (t[i] === '{') openBrackets++;
        if (t[i] === '}') openBrackets--;
        if (openBrackets === 0) { midIndex = i; break; }
      }
      if (midIndex !== -1 && t[midIndex + 1] === '{') {
        let openBrackets2 = 1;
        let endIndex = -1;
        for (let i = midIndex + 2; i < t.length; i++) {
          if (t[i] === '{') openBrackets2++;
          if (t[i] === '}') openBrackets2--;
          if (openBrackets2 === 0) { endIndex = i; break; }
        }
        if (endIndex !== -1) {
          const num = t.substring(match.index + 6, midIndex);
          const den = t.substring(midIndex + 2, endIndex);
          t = t.substring(0, match.index) + '(' + num + ')/(' + den + ')' + t.substring(endIndex + 1);
          changed = true;
        } else {
          t = t.replace(/\\frac\{/, 'frac(');
        }
      } else {
        t = t.replace(/\\frac\{/, 'frac(');
      }
    }
  }
  
  return t;
};

/**
 * Lightweight inline markdown parser for chat bubbles.
 * Handles: **bold**, *italic*, `code`, ```code blocks```, 
 * ## headers, - bullets, > blockquotes, --- dividers
 */
const MarkdownText: React.FC<{ text: string }> = ({ text }) => {
  if (!text) return null;

  // Extract <think>...</think> blocks
  const sections: { type: 'text' | 'think', content: string }[] = [];
  let remainingText = text;

  while (remainingText.length > 0) {
    const thinkStart = remainingText.indexOf('<think>');
    if (thinkStart === -1) {
      sections.push({ type: 'text', content: remainingText });
      break;
    }

    if (thinkStart > 0) {
      sections.push({ type: 'text', content: remainingText.slice(0, thinkStart) });
    }

    const thinkEnd = remainingText.indexOf('</think>', thinkStart);
    if (thinkEnd === -1) {
      // Unclosed think tag (currently streaming)
      sections.push({ type: 'think', content: remainingText.slice(thinkStart + 7) });
      break;
    } else {
      sections.push({ type: 'think', content: remainingText.slice(thinkStart + 7, thinkEnd) });
      remainingText = remainingText.slice(thinkEnd + 8);
    }
  }

  return (
    <View>
      {sections.map((sec, idx) => {
        if (sec.type === 'think') {
          return (
            <View key={idx} style={md.thinkContainer}>
              <Text style={md.thinkHeader}>🤔 Thinking Process</Text>
              <Text style={md.thinkText}>{sec.content}</Text>
            </View>
          );
        } else {
          return <MarkdownSection key={idx} text={sec.content} />;
        }
      })}
    </View>
  );
};

const MarkdownSection: React.FC<{ text: string }> = ({ text }) => {
  const lines = text.split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Code block (```)
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      elements.push(
        <View key={`cb-${i}`} style={md.codeBlock}>
          {lang ? <Text style={md.codeLang} selectable={true}>{lang}</Text> : null}
          <Text style={md.codeText} selectable={true}>{codeLines.join('\n')}</Text>
        </View>
      );
      continue;
    }

    // Math block ($$)
    if (line.trim().startsWith('$$')) {
      let isInlineBlock = line.trim().endsWith('$$') && line.trim() !== '$$';
      if (isInlineBlock) {
         elements.push(
           <View key={`math-${i}`} style={md.mathBlock}>
             <Text style={md.mathText} selectable={true}>{formatMath(line.replace(/\$\$/g, '').trim())}</Text>
           </View>
         );
         i++;
         continue;
      } else {
         const mathLines: string[] = [];
         let j = i + 1;
         while (j < lines.length && !lines[j].trim().startsWith('$$')) {
           mathLines.push(lines[j]);
           j++;
         }
         i = j + 1; // skip closing $$
         elements.push(
           <View key={`math-${i}`} style={md.mathBlock}>
             <Text style={md.mathText} selectable={true}>{formatMath(mathLines.join('\n'))}</Text>
           </View>
         );
         continue;
      }
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim()) || /^\*\*\*+$/.test(line.trim())) {
      elements.push(<View key={`hr-${i}`} style={md.hr} />);
      i++;
      continue;
    }

    // Headers
    if (line.startsWith('### ')) {
      elements.push(<Text selectable={true} key={`h3-${i}`} style={md.h3}>{parseInline(line.slice(4))}</Text>);
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      elements.push(<Text selectable={true} key={`h2-${i}`} style={md.h2}>{parseInline(line.slice(3))}</Text>);
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      elements.push(<Text selectable={true} key={`h1-${i}`} style={md.h1}>{parseInline(line.slice(2))}</Text>);
      i++;
      continue;
    }

    // Blockquote
    if (line.startsWith('> ')) {
      elements.push(
        <View key={`bq-${i}`} style={md.blockquote}>
          <Text selectable={true} style={md.blockquoteText}>{parseInline(line.slice(2))}</Text>
        </View>
      );
      i++;
      continue;
    }

    // Bullet list
    if (/^\s*[-*•]\s/.test(line)) {
      const content = line.replace(/^\s*[-*•]\s/, '');
      elements.push(
        <View key={`li-${i}`} style={md.listItem}>
          <Text style={md.bullet}>•</Text>
          <Text selectable={true} style={[s.text, { flex: 1 }]}>{parseInline(content)}</Text>
        </View>
      );
      i++;
      continue;
    }

    // Numbered list
    if (/^\s*\d+\.\s/.test(line)) {
      const match = line.match(/^\s*(\d+)\.\s(.*)/);
      if (match) {
        elements.push(
          <View key={`ol-${i}`} style={md.listItem}>
            <Text style={md.bullet}>{match[1]}.</Text>
            <Text selectable={true} style={[s.text, { flex: 1 }]}>{parseInline(match[2])}</Text>
          </View>
        );
        i++;
        continue;
      }
    }

    // Empty line → spacer
    if (line.trim() === '') {
      elements.push(<View key={`sp-${i}`} style={{ height: 8 }} />);
      i++;
      continue;
    }

    // Regular paragraph with inline formatting
    elements.push(
      <Text selectable={true} key={`p-${i}`} style={s.text}>{parseInline(line)}</Text>
    );
    i++;
  }

  return <View>{elements}</View>;
};

/**
 * Parse inline markdown: **bold**, *italic*, `code`, ~~strikethrough~~
 */
function parseInline(text: string): React.ReactNode[] {
  const result: React.ReactNode[] = [];
  // Regex patterns for inline formatting: bold, italic, code, strike, math
  const regex = /(\*\*\*(.+?)\*\*\*|\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`|~~(.+?)~~|\$(.+?)\$)/g;
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    // Add text before this match
    if (match.index > lastIndex) {
      result.push(text.slice(lastIndex, match.index));
    }

    if (match[2]) {
      // ***bold italic***
      result.push(<Text selectable={true} key={`bi-${match.index}`} style={{ fontWeight: '700', fontStyle: 'italic', color: '#dce4e1' }}>{match[2]}</Text>);
    } else if (match[3]) {
      // **bold**
      result.push(<Text selectable={true} key={`b-${match.index}`} style={{ fontWeight: '700', color: '#fbfffa' }}>{match[3]}</Text>);
    } else if (match[4]) {
      // *italic*
      result.push(<Text selectable={true} key={`i-${match.index}`} style={{ fontStyle: 'italic', color: '#b9cbc1' }}>{match[4]}</Text>);
    } else if (match[5]) {
      // `inline code`
      result.push(
        <Text selectable={true} key={`c-${match.index}`} style={md.inlineCode}>{match[5]}</Text>
      );
    } else if (match[6]) {
      // ~~strikethrough~~
      result.push(<Text selectable={true} key={`s-${match.index}`} style={{ textDecorationLine: 'line-through', color: '#83958c' }}>{match[6]}</Text>);
    } else if (match[7]) {
      // $math inline$
      result.push(<Text selectable={true} key={`m-${match.index}`} style={md.mathInline}>{formatMath(match[7])}</Text>);
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    result.push(text.slice(lastIndex));
  }

  return result.length > 0 ? result : [text];
}

// Markdown-specific styles
const md = StyleSheet.create({
  h1: { fontSize: 22, fontWeight: '800', color: '#fbfffa', marginVertical: 8, letterSpacing: -0.3 },
  h2: { fontSize: 18, fontWeight: '700', color: '#fbfffa', marginVertical: 6, letterSpacing: -0.2 },
  h3: { fontSize: 16, fontWeight: '700', color: '#dce4e1', marginVertical: 4 },
  codeBlock: {
    backgroundColor: '#0d1513',
    borderRadius: 12,
    padding: 14,
    marginVertical: 8,
    borderWidth: 1,
    borderColor: '#232c29',
  },
  codeLang: {
    fontSize: 10,
    fontWeight: '700',
    color: '#00e1ab',
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
  },
  codeText: {
    fontSize: 13,
    fontFamily: 'monospace',
    color: '#b9cbc1',
    lineHeight: 20,
  },
  inlineCode: {
    fontSize: 13,
    fontFamily: 'monospace',
    color: '#00e1ab',
    backgroundColor: '#0d1513',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  blockquote: {
    borderLeftWidth: 3,
    borderLeftColor: '#00e1ab',
    paddingLeft: 12,
    paddingVertical: 4,
    marginVertical: 4,
    backgroundColor: 'rgba(0, 225, 171, 0.04)',
    borderRadius: 4,
  },
  blockquoteText: {
    fontSize: 14,
    fontStyle: 'italic',
    color: '#b9cbc1',
    lineHeight: 22,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginVertical: 2,
    paddingLeft: 4,
  },
  bullet: {
    fontSize: 15,
    color: '#00e1ab',
    fontWeight: '700',
    width: 16,
  },
  hr: {
    height: 1,
    backgroundColor: '#3a4a43',
    marginVertical: 12,
  },
  thinkContainer: {
    borderLeftWidth: 2,
    borderLeftColor: '#5a6e64',
    paddingLeft: 12,
    marginVertical: 8,
    marginBottom: 12,
  },
  thinkHeader: {
    fontSize: 12,
    fontFamily: 'PlusJakartaSans-SemiBold',
    color: '#8fa89e',
    marginBottom: 4,
    fontStyle: 'italic',
  },
  thinkText: {
    fontSize: 13,
    color: '#8fa89e',
    lineHeight: 20,
    fontStyle: 'italic',
  },
  mathBlock: {
    backgroundColor: '#0d1513',
    padding: 12,
    borderRadius: 8,
    marginVertical: 6,
    borderLeftWidth: 3,
    borderLeftColor: '#ffe149',
    alignItems: 'center',
    justifyContent: 'center',
  },
  mathText: {
    fontSize: 15,
    fontFamily: 'monospace',
    color: '#ffe149',
    lineHeight: 24,
    textAlign: 'center',
  },
  mathInline: {
    fontSize: 14,
    fontFamily: 'monospace',
    color: '#ffe149',
  },
});

export const RichBubble: React.FC<RichBubbleProps> = ({ blocks, isUser }) => {
  const [fullscreenImage, setFullscreenImage] = useState<string | null>(null);
  const [thinkExpanded, setThinkExpanded] = useState(false);

  const toggleThink = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setThinkExpanded(!thinkExpanded);
  };

  const thinkBlocks = blocks.filter(b => b.type === 'think');
  const otherBlocks = blocks.filter(b => b.type !== 'think');

  const openInGallery = async (path: string) => {
    setFullscreenImage(null);
    try {
      await NativeOverlay.openMediaFile(path);
    } catch (e) {
      console.warn('[RichBubble] Failed to open in gallery:', e);
      // Fallback: try direct Linking
      try { await Linking.openURL(`file://${path}`); } catch {}
    }
  };

  const openVideo = async (path: string) => {
    try {
      // First copy to cache for proper access
      const cached = await NativeOverlay.copyToCache(path);
      await NativeOverlay.openMediaFile(cached);
    } catch (e) {
      console.warn('[RichBubble] Failed to open video:', e);
      try { await Linking.openURL(`file://${path}`); } catch {}
    }
  };

  const openFile = async (path: string) => {
    try {
      const cached = await NativeOverlay.copyToCache(path);
      await NativeOverlay.openMediaFile(cached);
    } catch (e) {
      console.warn('[RichBubble] Failed to open file:', e);
      try { await Linking.openURL(`file://${path}`); } catch {}
    }
  };

  return (
    <View>
      {/* Think Accordion */}
      {thinkBlocks.length > 0 && (
        <View style={s.thinkWrap}>
          <TouchableOpacity onPress={toggleThink} style={s.thinkHeader} activeOpacity={0.7}>
             <Text style={s.thinkIcon}>🧠</Text>
             <Text style={s.thinkLabel}>Agent Reasoning ({thinkBlocks.length} steps)</Text>
             <Text style={s.thinkChevron}>{thinkExpanded ? '▲' : '▼'}</Text>
          </TouchableOpacity>
          {thinkExpanded && (
            <View style={s.thinkContent}>
              {thinkBlocks.map((b, idx) => (
                <Text key={`think-${idx}`} style={s.thinkText}>• {b.value}</Text>
              ))}
            </View>
          )}
        </View>
      )}

      {/* Standard Blocks */}
      {otherBlocks.map((block, idx) => {
        switch (block.type) {
          case 'text':
            return (
              <MarkdownText key={idx} text={block.value || ''} />
            );

          case 'image':
            return (
              <MediaImage
                key={idx}
                path={block.path || ''}
                caption={block.caption}
                onTap={(cachePath) => setFullscreenImage(cachePath)}
              />
            );

          case 'video':
            return (
              <TouchableOpacity
                key={idx}
                style={s.videoWrap}
                onPress={() => openVideo(block.path || '')}
                activeOpacity={0.85}
              >
                <View style={s.videoInner}>
                  <Text style={s.playIcon}>▶️</Text>
                  <View>
                    <Text style={s.videoLabel}>Video</Text>
                    <Text style={s.videoPath} numberOfLines={1}>
                      {(block.path || '').split('/').pop()}
                    </Text>
                  </View>
                </View>
                {block.caption && <Text style={s.caption}>{block.caption}</Text>}
              </TouchableOpacity>
            );

          case 'link':
            return (
              <TouchableOpacity
                key={idx}
                style={s.linkWrap}
                onPress={() => Linking.openURL(block.url || '').catch(() => {})}
                activeOpacity={0.7}
              >
                <Text style={s.linkIcon}>🔗</Text>
                <Text style={s.linkText} numberOfLines={1}>{block.label}</Text>
              </TouchableOpacity>
            );

          case 'file':
            return (
              <TouchableOpacity
                key={idx}
                style={s.fileWrap}
                onPress={() => openFile(block.path || '')}
                activeOpacity={0.85}
              >
                <Text style={s.fileIcon}>{getFileIcon(block.name || '')}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={s.fileName} numberOfLines={1}>{block.name}</Text>
                  <Text style={s.filePath} numberOfLines={1}>{block.path}</Text>
                </View>
                <Text style={s.fileOpen}>OPEN</Text>
              </TouchableOpacity>
            );

          default:
            return null;
        }
      })}

      {/* Fullscreen Image Viewer Modal */}
      <Modal visible={!!fullscreenImage} transparent animationType="fade">
        <View style={s.modal}>
          <TouchableOpacity
            style={s.modalClose}
            onPress={() => setFullscreenImage(null)}
          >
            <Text style={{ fontSize: 24, color: C.on }}>✕</Text>
          </TouchableOpacity>

          {fullscreenImage && (
            <Image
              source={{ uri: `file://${fullscreenImage}?t=${Date.now()}` }}
              style={s.modalImage}
              resizeMode="contain"
            />
          )}

          {/* Open in Gallery button */}
          <TouchableOpacity
            style={s.galleryBtn}
            onPress={() => fullscreenImage && openInGallery(fullscreenImage)}
          >
            <Text style={s.galleryBtnText}>📷 Open in Gallery</Text>
          </TouchableOpacity>
        </View>
      </Modal>
    </View>
  );
};

const s = StyleSheet.create({
  text: {
    fontSize: 15, color: C.on, lineHeight: 22,
  },
  // Think Block
  thinkWrap: {
    marginVertical: 6, backgroundColor: 'rgba(0, 0, 0, 0.2)',
    borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: C.outVar,
  },
  thinkHeader: {
    flexDirection: 'row', alignItems: 'center', padding: 12, gap: 8,
  },
  thinkIcon: { fontSize: 16 },
  thinkLabel: { fontSize: 13, fontWeight: '700', color: C.onVar, flex: 1 },
  thinkChevron: { fontSize: 12, color: C.priDim },
  thinkContent: {
    paddingHorizontal: 12, paddingBottom: 12, paddingTop: 4,
    borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.05)',
  },
  thinkText: {
    color: '#83958c', fontSize: 12, fontFamily: 'monospace', marginBottom: 4, lineHeight: 18,
  },
  // Image
  imageWrap: {
    marginVertical: 8, borderRadius: 16, overflow: 'hidden',
    backgroundColor: C.surfHi, borderWidth: 1, borderColor: C.outVar,
  },
  image: {
    width: '100%', height: 200, borderRadius: 16,
  },
  caption: {
    fontSize: 12, color: C.onVar, paddingHorizontal: 12, paddingVertical: 6,
  },
  imageBadge: {
    position: 'absolute', bottom: 8, right: 8,
    backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 8, paddingVertical: 4,
    borderRadius: 8,
  },
  // Video
  videoWrap: {
    marginVertical: 8, backgroundColor: C.surfHi,
    borderRadius: 16, padding: 14,
    borderWidth: 1, borderColor: C.outVar,
  },
  videoInner: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
  },
  playIcon: { fontSize: 28 },
  videoLabel: { fontSize: 14, fontWeight: '700', color: C.on },
  videoPath: { fontSize: 11, color: C.onVar, maxWidth: 200 },
  // Link
  linkWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginVertical: 4, paddingVertical: 6,
  },
  linkIcon: { fontSize: 14 },
  linkText: {
    fontSize: 14, color: C.pri, textDecorationLine: 'underline',
    flex: 1,
  },
  // File
  fileWrap: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    marginVertical: 8, backgroundColor: C.surfHi,
    borderRadius: 12, padding: 12,
    borderWidth: 1, borderColor: C.outVar,
  },
  fileIcon: { fontSize: 24 },
  fileName: { fontSize: 13, fontWeight: '600', color: C.on },
  filePath: { fontSize: 10, color: C.onVar, marginTop: 2 },
  fileOpen: {
    fontSize: 11, fontWeight: '700', color: C.pri,
    letterSpacing: 1,
  },
  // Modal
  modal: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.95)',
    justifyContent: 'center', alignItems: 'center',
  },
  modalClose: {
    position: 'absolute', top: 56, right: 20, zIndex: 10,
    width: 44, height: 44, borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.1)',
    justifyContent: 'center', alignItems: 'center',
  },
  modalImage: {
    width: SCREEN_WIDTH - 32, height: SCREEN_WIDTH - 32,
  },
  galleryBtn: {
    marginTop: 24, backgroundColor: C.priCont,
    paddingHorizontal: 24, paddingVertical: 14,
    borderRadius: 24, borderWidth: 1, borderColor: C.priDim,
  },
  galleryBtnText: {
    fontSize: 15, fontWeight: '700', color: C.on,
  },
});
