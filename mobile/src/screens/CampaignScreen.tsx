import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  RefreshControl, ActivityIndicator, Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation';
import api from '../lib/api';
import { supabase } from '../lib/supabase';
import { fontFamily } from '../theme/fonts';
import { Contact } from '../types';
import { formatDistanceToNow } from 'date-fns';

type Props = NativeStackScreenProps<RootStackParamList, 'Campaign'>;

const STATUS_COLORS: Record<Contact['status'], { bg: string; text: string }> = {
  pending:     { bg: '#fef9c3', text: '#854d0e' },
  called:      { bg: '#dbeafe', text: '#1e40af' },
  in_progress: { bg: '#f3e8ff', text: '#6b21a8' },
  completed:   { bg: '#dcfce7', text: '#166534' },
  skipped:     { bg: '#f3f4f6', text: '#4b5563' },
};

const STATUS_EMOJI: Record<Contact['status'], string> = {
  pending: '🕐',
  called: '📞',
  in_progress: '🔄',
  completed: '✅',
  skipped: '⏭',
};

export default function CampaignScreen({ route, navigation }: Props) {
  const { campaignId, campaignName } = route.params;
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<'all' | Contact['status']>('all');

  const fetchContacts = useCallback(async () => {
    try {
      const { data } = await api.get(`/api/contacts/campaign/${campaignId}`);
      setContacts(data);
    } catch {
      Alert.alert('Error', 'Failed to load contacts');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [campaignId]);

  useEffect(() => {
    fetchContacts();
    navigation.setOptions({ title: campaignName });

    const channel = supabase
      .channel(`campaign-${campaignId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contacts' }, () => fetchContacts())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'call_attempts' }, () => fetchContacts())
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchContacts, campaignId, campaignName, navigation]);

  const counts = {
    all: contacts.length,
    pending: contacts.filter((c) => c.status === 'pending').length,
    called: contacts.filter((c) => c.status === 'called').length,
    in_progress: contacts.filter((c) => c.status === 'in_progress').length,
    completed: contacts.filter((c) => c.status === 'completed').length,
    skipped: contacts.filter((c) => c.status === 'skipped').length,
  };

  const filtered = contacts.filter((c) => filter === 'all' || c.status === filter);
  const total = contacts.length;
  const done = counts.called + counts.completed;
  const progress = total > 0 ? (done / total) * 100 : 0;

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#16a34a" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {/* Start Calling — full width, prominent */}
      <View style={styles.topActions}>
        <TouchableOpacity
          style={styles.startBtn}
          onPress={() => navigation.navigate('Calling', { campaignId, campaignName })}
        >
          <Text style={styles.startBtnEmoji}>📞</Text>
          <View>
            <Text style={styles.startBtnText}>Start Calling</Text>
            <Text style={styles.startBtnSub}>{counts.pending} contacts pending</Text>
          </View>
        </TouchableOpacity>
      </View>

      {/* Progress */}
      <View style={styles.progressSection}>
        <View style={styles.progressHeader}>
          <Text style={styles.progressLabel}>Campaign Progress</Text>
          <Text style={styles.progressPct}>{Math.round(progress)}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress}%` as `${number}%` }]} />
        </View>
        <View style={styles.stats}>
          {([
            ['🕐', 'Pending',  counts.pending,   '#854d0e', 'pending'],
            ['📞', 'Called',   counts.called,    '#1e40af', 'called'],
            ['✅', 'Done',     counts.completed, '#166534', 'completed'],
            ['⏭', 'Skipped',  counts.skipped,   '#4b5563', 'skipped'],
          ] as [string, string, number, string, Contact['status']][]).map(([emoji, label, val, color, status]) => (
            <TouchableOpacity key={label} style={styles.stat} onPress={() => setFilter(status)}>
              <Text style={styles.statEmoji}>{emoji}</Text>
              <Text style={[styles.statNum, { color }]}>{val}</Text>
              <Text style={styles.statLabel}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* Filter pills */}
      <View style={styles.filterRow}>
        {(['all', 'pending', 'called', 'completed', 'skipped'] as const).map((f) => (
          <TouchableOpacity
            key={f}
            onPress={() => setFilter(f)}
            style={[styles.filterPill, filter === f && styles.filterPillActive]}
          >
            <Text style={[styles.filterPillText, filter === f && styles.filterPillTextActive]}>
              {f === 'all'
                ? `All (${counts.all})`
                : `${STATUS_EMOJI[f as Contact['status']]} ${f} (${counts[f as keyof typeof counts]})`}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Contact list */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => { setRefreshing(true); fetchContacts(); }}
          />
        }
        contentContainerStyle={{ paddingBottom: 32 }}
        renderItem={({ item }) => {
          const sc = STATUS_COLORS[item.status];
          const attemptCount = item.call_attempts?.length ?? 0;
          const lastAttempt = item.call_attempts
            ?.slice()
            .sort((a, b) => b.attempt_number - a.attempt_number)[0];

          return (
            <View style={styles.contactCard}>
              <View style={styles.contactRow}>
                <View style={styles.contactAvatar}>
                  <Text style={styles.contactAvatarText}>
                    {item.name.trim().charAt(0).toUpperCase()}
                  </Text>
                </View>
                <View style={styles.contactInfo}>
                  <Text style={styles.contactName}>{item.name}</Text>
                  <Text style={styles.contactPhone}>{item.phone_number}</Text>
                  {item.original_remarks ? (
                    <Text style={styles.contactRemarks} numberOfLines={1}>
                      {item.original_remarks}
                    </Text>
                  ) : null}
                  {lastAttempt?.remarks ? (
                    <Text style={styles.lastNote} numberOfLines={1}>
                      💬 {lastAttempt.remarks}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.contactRight}>
                  <View style={[styles.statusBadge, { backgroundColor: sc.bg }]}>
                    <Text style={[styles.statusText, { color: sc.text }]}>
                      {STATUS_EMOJI[item.status]} {item.status}
                    </Text>
                  </View>
                  {attemptCount > 0 && (
                    <Text style={styles.attemptsText}>
                      {attemptCount} call{attemptCount !== 1 ? 's' : ''}
                    </Text>
                  )}
                  {item.follow_up_at && (
                    <Text style={styles.followUpText}>
                      📅 {formatDistanceToNow(new Date(item.follow_up_at), { addSuffix: true })}
                    </Text>
                  )}
                </View>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={styles.emptyEmoji}>🔍</Text>
            <Text style={styles.emptyText}>No contacts in this filter.</Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  topActions: { margin: 16, marginBottom: 10 },
  startBtn: {
    backgroundColor: '#16a34a', borderRadius: 16,
    paddingVertical: 16, paddingHorizontal: 20,
    flexDirection: 'row', alignItems: 'center', gap: 14,
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  startBtnEmoji: { fontSize: 28 },
  startBtnText: { color: '#fff', fontSize: 18, fontFamily: fontFamily.bold },
  startBtnSub: { color: '#bbf7d0', fontSize: 13, marginTop: 1 },

  progressSection: {
    marginHorizontal: 16, marginBottom: 10,
    backgroundColor: '#fff', borderRadius: 14, padding: 16,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 4, elevation: 1,
  },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  progressLabel: { fontSize: 13, fontFamily: fontFamily.medium, color: '#374151' },
  progressPct: { fontSize: 13, fontFamily: fontFamily.bold, color: '#16a34a' },
  progressTrack: {
    height: 8, backgroundColor: '#e5e7eb', borderRadius: 4,
    overflow: 'hidden', marginBottom: 14,
  },
  progressFill: { height: 8, backgroundColor: '#16a34a', borderRadius: 4 },
  stats: { flexDirection: 'row', justifyContent: 'space-around' },
  stat: { alignItems: 'center' },
  statEmoji: { fontSize: 16, marginBottom: 2 },
  statNum: { fontSize: 20, fontFamily: fontFamily.bold },
  statLabel: { fontSize: 11, color: '#6b7280', marginTop: 1 },

  filterRow: {
    flexDirection: 'row', paddingHorizontal: 12,
    marginBottom: 8, flexWrap: 'wrap', gap: 6,
  },
  filterPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 20, backgroundColor: '#e5e7eb' },
  filterPillActive: { backgroundColor: '#16a34a' },
  filterPillText: { fontSize: 12, color: '#374151', fontFamily: fontFamily.medium },
  filterPillTextActive: { color: '#fff' },

  contactCard: {
    marginHorizontal: 16, marginBottom: 8,
    backgroundColor: '#fff', borderRadius: 12, padding: 14,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05, shadowRadius: 3, elevation: 1,
  },
  contactRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  contactAvatar: {
    width: 42, height: 42, borderRadius: 21,
    backgroundColor: '#dcfce7', justifyContent: 'center', alignItems: 'center', flexShrink: 0,
  },
  contactAvatarText: { fontSize: 17, fontFamily: fontFamily.bold, color: '#16a34a' },
  contactInfo: { flex: 1 },
  contactName: { fontSize: 15, fontFamily: fontFamily.semibold, color: '#111827' },
  contactPhone: { fontSize: 13, color: '#6b7280', marginTop: 2, fontFamily: 'monospace' },
  contactRemarks: { fontSize: 12, color: '#9ca3af', marginTop: 3 },
  lastNote: { fontSize: 12, color: '#6b7280', marginTop: 3, fontStyle: 'italic' },
  contactRight: { alignItems: 'flex-end', gap: 4, flexShrink: 0 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusText: { fontSize: 11, fontFamily: fontFamily.semibold },
  attemptsText: { fontSize: 11, color: '#6b7280' },
  followUpText: { fontSize: 11, color: '#c2410c', maxWidth: 110, textAlign: 'right' },

  empty: { alignItems: 'center', paddingVertical: 40 },
  emptyEmoji: { fontSize: 32, marginBottom: 8 },
  emptyText: { fontSize: 15, color: '#9ca3af' },
});
