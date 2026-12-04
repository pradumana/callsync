import React, { useEffect, useState, useCallback, useMemo } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  RefreshControl, ActivityIndicator, Alert,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation';
import api from '../lib/api';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';
import { Campaign, Contact } from '../types';
import { formatDistanceToNow } from 'date-fns';
import { fontFamily } from '../theme/fonts';
import { useColors, ColorTokens } from '../theme/colors';

type Props = NativeStackScreenProps<RootStackParamList, 'Dashboard'>;

interface PendingRecall extends Contact {
  campaigns: { campaign_name: string };
  is_overdue?: boolean;
}

export default function DashboardScreen({ navigation }: Props) {
  const { user, signOut } = useAuth();
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [recalls, setRecalls] = useState<PendingRecall[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = useCallback(async () => {
    try {
      const [campRes, recallRes] = await Promise.all([
        api.get('/api/campaigns'),
        api.get('/api/call-attempts/pending-recalls'),
      ]);
      setCampaigns(campRes.data);
      setRecalls(recallRes.data);
    } catch {
      Alert.alert('Error', 'Failed to load data. Check your network and API URL.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const handleSignOut = async () => {
    try { await signOut(); } catch { /* ignore */ }
  };

  useEffect(() => {
    fetchData();
    navigation.setOptions({
      headerRight: () => (
        <TouchableOpacity onPress={handleSignOut} style={{ marginRight: 4 }}>
          <Text style={{ color: '#fff', fontSize: 14 }}>Sign out</Text>
        </TouchableOpacity>
      ),
    });

    // Realtime: campaigns, contacts, and call attempts pushed from the web
    // app (or another device) appear on this dashboard without a manual refresh.
    const channel = supabase
      .channel('mobile-dashboard')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'campaigns' }, () => fetchData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contacts' }, () => fetchData())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'call_attempts' }, () => fetchData())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchData]);

  // Keep the screen data fresh when the user returns to it after a call
  useEffect(() => {
    const unsub = navigation.addListener('focus', () => fetchData());
    return unsub;
  }, [navigation, fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: colors.background }]}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.container}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      ListHeaderComponent={
        <View>
          {/* User greeting */}
          <View style={styles.header}>
            <Text style={styles.greeting}>Hello 👋</Text>
            <Text style={styles.email}>{user?.email}</Text>
          </View>

          {/* Pending recalls */}
          {recalls.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>⏰ Pending Recalls ({recalls.length})</Text>
              {recalls.map((r) => (
                <TouchableOpacity
                  key={r.id}
                  style={[
                    styles.recallCard,
                    r.is_overdue === false && styles.recallCardUpcoming,
                  ]}
                  onPress={() =>
                    navigation.navigate('Campaign', {
                      campaignId: r.campaign_id,
                      campaignName: r.campaigns?.campaign_name || 'Campaign',
                    })
                  }
                >
                  <Text style={styles.recallName}>
                    {r.is_overdue === false ? '📅 ' : '🔴 '}{r.name}
                  </Text>
                  <Text style={styles.recallMeta}>
                    {r.phone_number} · {r.campaigns?.campaign_name}
                  </Text>
                  <Text style={[styles.recallTime, r.is_overdue === false && styles.recallTimeUpcoming]}>
                    {r.follow_up_at
                      ? formatDistanceToNow(new Date(r.follow_up_at), { addSuffix: true })
                      : '—'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Campaigns header */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>📋 Campaigns</Text>
          </View>
        </View>
      }
      data={campaigns}
      keyExtractor={(item) => item.id}
      contentContainerStyle={{ paddingBottom: 32 }}
      renderItem={({ item }) => {
        // contacts is typed as { count: number }[] by Supabase
        const total = (item as unknown as { contacts: { count: number }[] }).contacts?.[0]?.count ?? 0;
        return (
          <TouchableOpacity
            style={styles.campaignCard}
            onPress={() =>
              navigation.navigate('Campaign', {
                campaignId: item.id,
                campaignName: item.campaign_name,
              })
            }
          >
            <View style={styles.campaignIcon}>
              <Text style={{ fontSize: 22 }}>📁</Text>
            </View>
            <View style={styles.campaignText}>
              <Text style={styles.campaignName}>{item.campaign_name}</Text>
              <Text style={styles.campaignMeta}>
                {total > 0 ? `${total} contacts · ` : ''}
                Created {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
              </Text>
            </View>
            <Text style={styles.arrow}>›</Text>
          </TouchableOpacity>
        );
      }}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={styles.emptyText}>No campaigns yet.</Text>
          <Text style={styles.emptySubText}>Upload a contact list from the web app to get started.</Text>
        </View>
      }
    />
  );
}

const makeStyles = (colors: ColorTokens) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  header: { padding: 20, paddingBottom: 8 },
  greeting: { fontSize: 22, fontFamily: fontFamily.bold, color: colors.text },
  email: { fontSize: 13, color: colors.subtext, marginTop: 2 },
  section: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 8 },
  sectionTitle: { fontSize: 15, fontFamily: fontFamily.semibold, color: colors.subtext },
  recallCard: {
    marginHorizontal: 20, marginBottom: 8,
    backgroundColor: colors.card, borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: colors.border,
  },
  recallCardUpcoming: {
    borderColor: colors.border,
  },
  recallName: { fontSize: 15, fontFamily: fontFamily.semibold, color: colors.text },
  recallMeta: { fontSize: 13, color: colors.subtext, marginTop: 2 },
  recallTime: { fontSize: 13, color: '#c2410c', marginTop: 4, fontFamily: fontFamily.medium },
  recallTimeUpcoming: { color: '#0f766e' },
  campaignCard: {
    marginHorizontal: 20, marginBottom: 10,
    backgroundColor: colors.card, borderRadius: 14, padding: 16,
    flexDirection: 'row', alignItems: 'center', gap: 12,
    shadowColor: '#000', shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06, shadowRadius: 4, elevation: 2,
  },
  campaignIcon: {
    width: 46, height: 46, borderRadius: 12,
    backgroundColor: '#dcfce7', justifyContent: 'center', alignItems: 'center',
    flexShrink: 0,
  },
  campaignText: { flex: 1 },
  campaignName: { fontSize: 15, fontFamily: fontFamily.semibold, color: colors.text },
  campaignMeta: { fontSize: 13, color: colors.subtext, marginTop: 2 },
  arrow: { fontSize: 24, color: colors.border },
  empty: { alignItems: 'center', paddingVertical: 48, paddingHorizontal: 32 },
  emptyText: { fontSize: 16, fontFamily: fontFamily.semibold, color: colors.text, textAlign: 'center' },
  emptySubText: { fontSize: 14, color: colors.subtext, marginTop: 8, textAlign: 'center' },
});
