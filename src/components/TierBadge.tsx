import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { PrivilegeManager, NukkyTier } from '../core/engine/PrivilegeManager';

interface TierBadgeProps {
  onPress?: () => void;
}

export const TierBadge: React.FC<TierBadgeProps> = ({ onPress }) => {
  const [tier, setTier] = useState<NukkyTier>('mini');
  const [skillCount, setSkillCount] = useState(0);

  useEffect(() => {
    // Initial fetch
    setTier(PrivilegeManager.getCurrentTier());
    setSkillCount(PrivilegeManager.getActiveSkills().length);

    // Subscribe to live tier changes
    const unsubscribe = PrivilegeManager.onStateChange((state) => {
      setTier(PrivilegeManager.getCurrentTier());
      setSkillCount(PrivilegeManager.getActiveSkills().length);
    });

    return unsubscribe;
  }, []);

  const getTierData = () => {
    switch (tier) {
      case 'pro': return { label: 'PRO', bg: '#ffe149', text: '#002116', icon: '⚡' };
      case 'lite_plus': return { label: 'LITE+', bg: '#00ffc2', text: '#002116', icon: '🚀' };
      default: return { label: 'MINI', bg: '#151d1b', text: '#dce4e1', icon: '🛡️' };
    }
  };

  const data = getTierData();

  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.8} style={styles.container}>
      <View style={[styles.badge, { backgroundColor: data.bg }]}>
        <Text style={[styles.badgeText, { color: data.text }]}>
          {data.icon} {data.label}
        </Text>
      </View>
      <Text style={styles.skillCount}>{skillCount} Skills Active</Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    marginVertical: 10,
  },
  badge: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#3a4a43',
    elevation: 2,
  },
  badgeText: {
    fontWeight: '800',
    fontSize: 14,
    letterSpacing: 1,
  },
  skillCount: {
    marginTop: 6,
    fontSize: 12,
    color: '#83958c',
    fontWeight: '600',
    fontFamily: 'monospace'
  }
});
