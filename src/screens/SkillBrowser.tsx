import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, Switch } from 'react-native';
import { SkillRegistry, Skill } from '../core/skills/SkillRegistry';
import { PrivilegeManager } from '../core/engine/PrivilegeManager';

interface SkillRowProps {
  skill: Skill;
  isActive: boolean;
}

const SkillRow: React.FC<SkillRowProps> = ({ skill, isActive }) => (
  <View style={[styles.skillRow, !isActive && styles.skillRowInactive]}>
    <View style={styles.skillHeader}>
      <Text style={styles.skillName}>{skill.name}</Text>
      <View style={[styles.methodBadge, { backgroundColor: getMethodColor(skill.tool) }]}>
        <Text style={styles.methodText}>{skill.tool.toUpperCase()}</Text>
      </View>
    </View>
    <Text style={styles.skillDesc} numberOfLines={2}>{skill.description}</Text>
    <View style={styles.layerRow}>
      <Text style={styles.layerText}>Layer {skill.layer}{skill.proOnly ? ' (PRO)' : ''}</Text>
      {!isActive && <Text style={styles.lockedText}>🔒 LOCKED</Text>}
    </View>
  </View>
);

const getMethodColor = (tool: string) => {
  switch (tool) {
    case 'shell': return '#4CAF50';
    case 'a11y': return '#2196F3';
    case 'sysinfo': return '#9C27B0';
    case 'tile': return '#FF9800';
    case 'network': return '#00BCD4';
    case 'root': return '#F44336';
    default: return '#607D8B';
  }
};

export const SkillBrowser: React.FC = () => {
  const [activeSkills, setActiveSkills] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState(false);
  const categories = SkillRegistry.getCategories();

  useEffect(() => {
    const updateActive = () => {
      const active = SkillRegistry.getSkillsForState(PrivilegeManager.getState());
      setActiveSkills(new Set(active.map(s => s.id)));
    };
    
    updateActive();
    return PrivilegeManager.onStateChange(updateActive);
  }, []);

  return (
    <ScrollView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Nukky Skill Registry</Text>
        <Text style={styles.subtitle}>
          {activeSkills.size} of {SkillRegistry.getTotalCount()} skills unlocked
        </Text>
        
        <View style={styles.toggleRow}>
          <Text style={styles.toggleText}>Show locked skills</Text>
          <Switch value={showAll} onValueChange={setShowAll} />
        </View>
      </View>

      {categories.map(category => {
        const catSkills = SkillRegistry.getSkillsByCategory(category);
        const visibleSkills = showAll 
          ? catSkills 
          : catSkills.filter(s => activeSkills.has(s.id));

        if (visibleSkills.length === 0) return null;

        return (
          <View key={category} style={styles.categoryBlock}>
            <Text style={styles.categoryTitle}>{category.toUpperCase()}</Text>
            {visibleSkills.map(skill => (
              <SkillRow 
                key={skill.id} 
                skill={skill} 
                isActive={activeSkills.has(skill.id)} 
              />
            ))}
          </View>
        );
      })}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0d1513' },
  header: { padding: 20, paddingBottom: 10 },
  title: { fontSize: 24, fontWeight: 'bold', color: '#dce4e1', letterSpacing: -0.5 },
  subtitle: { fontSize: 14, color: '#b9cbc1', marginTop: 4, fontFamily: 'monospace' },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 15 },
  toggleText: { color: '#dce4e1', fontSize: 16 },
  categoryBlock: { marginBottom: 20, paddingHorizontal: 15 },
  categoryTitle: { color: '#00ffc2', fontSize: 12, fontWeight: 'bold', letterSpacing: 1.5, marginBottom: 10, marginLeft: 5, textTransform: 'uppercase' },
  skillRow: { backgroundColor: '#151d1b', padding: 15, borderRadius: 12, marginBottom: 10, borderWidth: 1, borderColor: '#3a4a43' },
  skillRowInactive: { opacity: 0.5, borderColor: '#19211f' },
  skillHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 },
  skillName: { color: '#dce4e1', fontSize: 16, fontWeight: '600', flex: 1 },
  methodBadge: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, marginLeft: 10 },
  methodText: { color: '#fbfffa', fontSize: 10, fontWeight: 'bold', letterSpacing: 0.5 },
  skillDesc: { color: '#83958c', fontSize: 13, lineHeight: 18, marginBottom: 10 },
  layerRow: { flexDirection: 'row', justifyContent: 'space-between' },
  layerText: { color: '#b9cbc1', fontSize: 12, fontWeight: 'bold', fontFamily: 'monospace' },
  lockedText: { color: '#ffb4ab', fontSize: 12, fontWeight: 'bold', fontFamily: 'monospace' },
});
