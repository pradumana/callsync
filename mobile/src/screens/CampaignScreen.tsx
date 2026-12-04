import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  RefreshControl, ActivityIndicator, Alert, Linking,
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

    // Realtime: statuses and call attempts made on the web (or another
    // device) update this campaign's contact list without a manual refresh.
    const channel = supabase
      .channel(`campaign-${campaignId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contacts' }, () => fetchContacts())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'call_attempts' }, () => fetchContacts())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchContacts, campaignId, campaignName, navigation]);

  const handleDownload = async () => {
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (!token) {
        Alert.alert('Session Expired', 'Please sign in again, then retry the download.');
        return;
      }
      const baseUrl = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:4000';

      Alert.alert(
        'Export Format',
        'Choose a format to download.',
        [
          {
            text: 'Excel (.xlsx)',
            onPress: async () => {
              const url = `${baseUrl}/api/campaigns/${campaignId}/download?token=${encodeURIComponent(token)}`;
              try {
                await Linking.openURL(url);
              } catch {
                Alert.alert('Error', 'Failed to open download link. No browser found on this device.');
              }
            },
          },
          {
            text: 'Google Sheets (.csv)',
            onPress: async () => {
              const url = `${baseUrl}/api/campaigns/${campaignId}/download/csv?token=${encodeURIComponent(token)}`;
              try {
                await Linking.openURL(url);
              } catch {
                Alert.alert('Error', 'Failed to open download link. No browser found on this device.');
              }
            },
          },
          { text: 'Cancel', style: 'cancel' },
        ]
      );
    } catch {
      Alert.alert('Error', 'Failed to open download link. No browser found on this device.');
    }
  };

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
      {/* Start Calling + Download buttons */}
      <View style={styles.topActions}>
        <TouchableOpacity
          style={[styles.startBtn, { flex: 1 }]}
          onPress={() => navigation.navigate('Calling', { campaignId, campaignName })}
        >
          <Text style={styles.startBtnText}>📞  Start Calling</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.downloadBtn} onPress={handleDownload}>
          <Text style={styles.downloadBtnText}>📥 Export</Text>
        </TouchableOpacity>
      </View>

      {/* Progress bar */}
      <View style={styles.progressSection}>
        <View style={styles.progressHeader}>
          <Text style={styles.progressLabel}>Progress</Text>
          <Text style={styles.progressPct}>{Math.round(progress)}%</Text>
        </View>
        <View style={styles.progressTrack}>
          <View style={[styles.progressFill, { width: `${progress}%` as `${number}%` }]} />
        </View>
        <View style={styles.stats}>
          {([
            ['Pending', counts.pending, '#854d0e'],
            ['Called', counts.called, '#1e40af'],
            ['Done', counts.completed, '#166534'],
            ['Skipped', counts.skipped, '#4b5563'],
          ] as [string, number, string][]).map(([label, val, color]) => (
            <View key={label} style={styles.stat}>
              <Text style={[styles.statNum, { color }]}>{val}</Text>
              <Text style={styles.statLabel}>{label}</Text>
            </View>
          ))}
        </View>
      </View>

      {/* Filter pills */}
      <View style={styles.filterRow}>
        {(['all', 'pending', 'in_progress', 'called', 'completed', 'skipped'] as const).map((f) => (
          <TouchableOpacity
            key={f}
            onPress={() => setFilter(f)}
            style={[styles.filterPill, filter === f && styles.filterPillActive]}
          >
            <Text style={[styles.filterPillText, filter === f && styles.filterPillTextActive]}>
              {f === 'in_progress' ? 'in progress' : f} ({counts[f]})
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Contact list */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); fetchContacts(); }} />}
        contentContainerStyle={{ paddingBottom: 32 }}
        renderItem={({ item }) => {
          const sc = STATUS_COLORS[item.status];
          const attemptCount = item.call_attempts?.length ?? 0;
          return (
            <View style={styles.contactCard}>
              <View style={styles.contactRow}>
                <View style={styles.contactInfo}>
                  <Text style={styles.contactName}>{item.name}</Text>
                  <Text style={styles.contactPhone}>{item.phone_number}</Text>
                  {item.original_remarks ? (
                    <Text style={styles.contactRemarks} numberOfLines={2}>{item.original_remarks}</Text>
                  ) : null}
                </View>
                <View style={styles.contactRight}>
                  <View style={[styles.statusBadge, { backgroundColor: sc.bg }]}>
                    <Text style={[styles.statusText, { color: sc.text }]}>{item.status}</Text>
                  </View>
                  {attemptCount > 0 && (
                    <Text style={styles.attemptsText}>{attemptCount} call{attemptCount > 1 ? 's' : ''}</Text>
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
  topActions: { flexDirection: 'row', margin: 16, gap: 10, alignItems: 'stretch' },
  startBtn: {
    backgroundColor: '#16a34a', borderRadius: 14, padding: 18,
    alignItems: 'center',
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  startBtnText: { color: '#fff', fontSize: 18, fontFamily: fontFamily.bold },
  downloadBtn: {
    backgroundColor: '#fff', borderRadius: 14, padding: 18,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: '#16a34a', minWidth: 80,
  },
  downloadBtnText: { color: '#16a34a', fontSize: 14, fontFamily: fontFamily.bold },
  progressSection: { marginHorizontal: 16, marginBottom: 12, backgroundColor: '#fff', borderRadius: 14, padding: 16 },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  progressLabel: { fontSize: 14, fontFamily: fontFamily.medium, color: '#374151' },
  progressPct: { fontSize: 14, fontFamily: fontFamily.bold, color: '#16a34a' },
  progressTrack: { height: 8, backgroundColor: '#e5e7eb', borderRadius: 4, overflow: 'hidden', marginBottom: 12 },
  progressFill: { height: 8, backgroundColor: '#16a34a', borderRadius: 4 },
  stats: { flexDirection: 'row', justifyContent: 'space-around' },
  stat: { alignItems: 'center' },
  statNum: { fontSize: 20, fontFamily: fontFamily.bold },
  statLabel: { fontSize: 11, color: '#6b7280', marginTop: 2 },
  filterRow: { flexDirection: 'row', paddingHorizontal: 12, marginBottom: 8, flexWrap: 'wrap', gap: 6 },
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
  contactRow: { flexDirection: 'row', gap: 12 },
  contactInfo: { flex: 1 },
  contactName: { fontSize: 15, fontFamily: fontFamily.semibold, color: '#111827' },
  contactPhone: { fontSize: 13, color: '#6b7280', marginTop: 2, fontFamily: 'monospace' },
  contactRemarks: { fontSize: 12, color: '#9ca3af', marginTop: 4 },
  contactRight: { alignItems: 'flex-end', gap: 4 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  statusText: { fontSize: 11, fontFamily: fontFamily.semibold },
  attemptsText: { fontSize: 11, color: '#6b7280' },
  followUpText: { fontSize: 11, color: '#c2410c' },
  empty: { alignItems: 'center', paddingVertical: 32 },
  emptyText: { fontSize: 15, color: '#9ca3af' },
});
