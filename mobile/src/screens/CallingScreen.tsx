import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Linking, Alert,
  ScrollView, TextInput, Modal, Platform, ActivityIndicator,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation';
import api from '../lib/api';
import { Contact, CallAttempt } from '../types';
import { format, addMinutes, addHours, addDays } from 'date-fns';

/** Outcomes that trigger the WhatsApp no-answer follow-up prompt */
const WHATSAPP_TRIGGER_OUTCOMES: Array<CallAttempt['outcome']> = ['no_answer', 'busy'];

type Props = NativeStackScreenProps<RootStackParamList, 'Calling'>;
type Outcome = CallAttempt['outcome'];
type Phase = 'loading' | 'ready' | 'logging' | 'done';

const OUTCOMES: { value: Outcome; label: string; emoji: string }[] = [
  { value: 'connected',    label: 'Connected',         emoji: '✅' },
  { value: 'completed',    label: 'Completed',         emoji: '🏁' },
  { value: 'no_answer',    label: 'No Answer',         emoji: '📵' },
  { value: 'busy',         label: 'Busy',              emoji: '🔴' },
  { value: 'callback',     label: 'Callback Requested', emoji: '📞' },
  { value: 'wrong_number', label: 'Wrong Number',      emoji: '❌' },
];

const RECALL_QUICK = [
  { label: '30 min',   getDate: () => addMinutes(new Date(), 30) },
  { label: '2 hours',  getDate: () => addHours(new Date(), 2) },
  { label: 'Tomorrow', getDate: () => addDays(new Date(), 1) },
];

export default function CallingScreen({ route, navigation }: Props) {
  const { campaignId } = route.params;

  const [phase, setPhase] = useState<Phase>('loading');
  const [contact, setContact] = useState<Contact | null>(null);
  const [outcome, setOutcome] = useState<Outcome>('connected');
  const [remarks, setRemarks] = useState('');
  const [duration, setDuration] = useState('');
  const [scheduleRecall, setScheduleRecall] = useState(false);
  const [recallDate, setRecallDate] = useState('');
  const [showDateModal, setShowDateModal] = useState(false);
  const [saving, setSaving] = useState(false);

  // WhatsApp no-answer prompt
  const [whatsappUrl, setWhatsappUrl] = useState<string | null>(null);
  const [whatsappContact, setWhatsappContact] = useState<string | null>(null);
  const [showWhatsappModal, setShowWhatsappModal] = useState(false);

  const loadNextContact = useCallback(async () => {
    setPhase('loading');
    setOutcome('connected');
    setRemarks('');
    setDuration('');
    setScheduleRecall(false);
    setRecallDate('');

    try {
      const { data } = await api.get(`/api/contacts/campaign/${campaignId}/next`);
      setContact(data);
      setPhase('ready');
    } catch {
      setPhase('done');
    }
  }, [campaignId]);

  useEffect(() => {
    loadNextContact();
  }, [loadNextContact]);

  const handleCall = async () => {
    if (!contact) return;
    // Clean phone number and open dialer
    const phone = contact.phone_number.replace(/\s+/g, '').replace(/[^\d+]/g, '');
    if (!phone) {
      Alert.alert('Invalid Number', 'This contact has no valid phone number. Skip or mark it complete.');
      return;
    }
    const url = `tel:${phone}`;

    const supported = await Linking.canOpenURL(url);
    if (!supported) {
      Alert.alert('Cannot Open Dialer', 'Your device cannot open the phone dialer.');
      return;
    }

    await Linking.openURL(url);
    // After returning from dialer, show logging form
    setPhase('logging');
  };

  const handleSave = async () => {
    if (!contact) return;

    // Validate the custom recall date before constructing the payload —
    // an invalid string would throw RangeError in new Date().toISOString()
    if (scheduleRecall && recallDate) {
      const d = new Date(recallDate);
      if (isNaN(d.getTime())) {
        Alert.alert(
          'Invalid Recall Time',
          'Please use the format YYYY-MM-DDTHH:MM, e.g. 2024-12-31T14:30.'
        );
        return;
      }
      if (d.getTime() < Date.now()) {
        Alert.alert('Invalid Recall Time', 'The recall time must be in the future.');
        return;
      }
    }

    // Validate duration if provided
    let durationSeconds: number | undefined;
    if (duration.trim()) {
      durationSeconds = parseInt(duration, 10);
      if (isNaN(durationSeconds) || durationSeconds < 0 || durationSeconds > 86400) {
        Alert.alert('Invalid Duration', 'Duration must be a number of seconds between 0 and 86400.');
        return;
      }
    }

    setSaving(true);

    try {
      const { data } = await api.post(`/api/call-attempts/contact/${contact.id}`, {
        outcome,
        remarks: remarks.trim() || undefined,
        duration_seconds: durationSeconds,
        follow_up_at: scheduleRecall && recallDate ? new Date(recallDate).toISOString() : undefined,
      });

      // If the backend signals a WhatsApp follow-up is appropriate, show the prompt
      if (data.whatsappUrl && WHATSAPP_TRIGGER_OUTCOMES.includes(outcome)) {
        setWhatsappUrl(data.whatsappUrl);
        setWhatsappContact(contact.name);
        setShowWhatsappModal(true);
      } else {
        loadNextContact();
      }
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error || 'Failed to save';
      Alert.alert('Error', msg);
    } finally {
      setSaving(false);
    }
  };

  /** Opens WhatsApp with the pre-filled message, then moves to the next contact. */
  const handleSendWhatsApp = async () => {
    if (!whatsappUrl) return;
    try {
      const supported = await Linking.canOpenURL(whatsappUrl);
      if (!supported) {
        Alert.alert(
          'WhatsApp Not Found',
          'WhatsApp does not appear to be installed on this device. The call has been logged.',
        );
      } else {
        await Linking.openURL(whatsappUrl);
      }
    } catch {
      Alert.alert('Error', 'Could not open WhatsApp.');
    } finally {
      setShowWhatsappModal(false);
      setWhatsappUrl(null);
      setWhatsappContact(null);
      loadNextContact();
    }
  };

  /** Dismisses the WhatsApp prompt without sending and moves to the next contact. */
  const handleSkipWhatsApp = () => {
    setShowWhatsappModal(false);
    setWhatsappUrl(null);
    setWhatsappContact(null);
    loadNextContact();
  };

  const handleSkip = async () => {
    if (!contact) return;
    try {
      await api.patch(`/api/contacts/${contact.id}/status`, { status: 'skipped' });
      loadNextContact();
    } catch {
      Alert.alert('Error', 'Failed to skip contact');
    }
  };

  const handleMarkComplete = async () => {
    if (!contact) return;
    try {
      await api.patch(`/api/contacts/${contact.id}/status`, { status: 'completed' });
      loadNextContact();
    } catch {
      Alert.alert('Error', 'Failed to update status');
    }
  };

  if (phase === 'loading') {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#4f46e5" />
        <Text style={{ marginTop: 12, color: '#6b7280' }}>Loading next contact…</Text>
      </View>
    );
  }

  if (phase === 'done') {
    return (
      <View style={styles.center}>
        <Text style={styles.doneEmoji}>🎉</Text>
        <Text style={styles.doneTitle}>All done!</Text>
        <Text style={styles.doneSubtitle}>No more contacts to call in this campaign.</Text>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Text style={styles.backBtnText}>Back to Campaign</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (!contact) return null;

  const attemptCount = (contact.call_attempts?.length ?? 0) + 1;

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ paddingBottom: 40 }}>
      {/* Contact card */}
      <View style={styles.contactCard}>
        <View style={styles.attemptBadge}>
          <Text style={styles.attemptBadgeText}>Attempt #{attemptCount}</Text>
        </View>
        <Text style={styles.contactName}>{contact.name}</Text>
        <Text style={styles.contactPhone}>{contact.phone_number}</Text>

        {contact.original_remarks ? (
          <View style={styles.remarksBox}>
            <Text style={styles.remarksLabel}>Original Remarks</Text>
            <Text style={styles.remarksText}>{contact.original_remarks}</Text>
          </View>
        ) : null}

        {/* Previous attempts */}
        {contact.call_attempts && contact.call_attempts.length > 0 && (
          <View style={styles.historyBox}>
            <Text style={styles.remarksLabel}>Call History</Text>
            {contact.call_attempts
              .slice()
              .sort((a, b) => a.attempt_number - b.attempt_number)
              .map((att) => (
                <View key={att.id} style={styles.historyItem}>
                  <Text style={styles.historyMeta}>
                    #{att.attempt_number} · {att.outcome} · {format(new Date(att.call_date), 'dd MMM, HH:mm')}
                  </Text>
                  {att.remarks ? <Text style={styles.historyRemarks}>{att.remarks}</Text> : null}
                </View>
              ))}
          </View>
        )}
      </View>

      {/* Call button (shown in ready phase) */}
      {phase === 'ready' && (
        <View style={styles.actions}>
          <TouchableOpacity style={styles.callBtn} onPress={handleCall}>
            <Text style={styles.callBtnText}>📞  Call Now</Text>
          </TouchableOpacity>
          <View style={styles.secondaryActions}>
            <TouchableOpacity style={styles.skipBtn} onPress={handleSkip}>
              <Text style={styles.skipBtnText}>Skip →</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.completeBtn} onPress={handleMarkComplete}>
              <Text style={styles.completeBtnText}>✓ Mark Complete</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity
            style={styles.logOnlyBtn}
            onPress={() => setPhase('logging')}
          >
            <Text style={styles.logOnlyBtnText}>Log without calling</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Logging form (shown after call returns) */}
      {phase === 'logging' && (
        <View style={styles.logForm}>
          <Text style={styles.logTitle}>Log this call</Text>

          {/* Outcome */}
          <Text style={styles.fieldLabel}>Outcome</Text>
          <View style={styles.outcomesGrid}>
            {OUTCOMES.map((o) => (
              <TouchableOpacity
                key={o.value}
                onPress={() => setOutcome(o.value)}
                style={[styles.outcomeBtn, outcome === o.value && styles.outcomeBtnActive]}
              >
                <Text style={styles.outcomeEmoji}>{o.emoji}</Text>
                <Text style={[styles.outcomeBtnText, outcome === o.value && styles.outcomeBtnTextActive]}>
                  {o.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Remarks */}
          <Text style={styles.fieldLabel}>Remarks</Text>
          <TextInput
            style={styles.textArea}
            value={remarks}
            onChangeText={setRemarks}
            placeholder="Notes about this call…"
            multiline
            numberOfLines={4}
          />

          {/* Duration */}
          <Text style={styles.fieldLabel}>Duration (seconds, optional)</Text>
          <TextInput
            style={styles.input}
            value={duration}
            onChangeText={setDuration}
            placeholder="e.g. 90"
            keyboardType="numeric"
          />

          {/* Recall */}
          <TouchableOpacity
            style={styles.recallToggle}
            onPress={() => setScheduleRecall(!scheduleRecall)}
          >
            <View style={[styles.checkbox, scheduleRecall && styles.checkboxChecked]}>
              {scheduleRecall && <Text style={{ color: '#fff', fontSize: 12, lineHeight: 16 }}>✓</Text>}
            </View>
            <Text style={styles.fieldLabel}>Schedule recall</Text>
          </TouchableOpacity>

          {scheduleRecall && (
            <View style={styles.recallSection}>
              <View style={styles.recallQuick}>
                {RECALL_QUICK.map((opt) => (
                  <TouchableOpacity
                    key={opt.label}
                    style={styles.recallQuickBtn}
                    onPress={() => {
                      const d = opt.getDate();
                      setRecallDate(format(d, "yyyy-MM-dd'T'HH:mm"));
                    }}
                  >
                    <Text style={styles.recallQuickText}>{opt.label}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={styles.recallQuickBtn}
                  onPress={() => setShowDateModal(true)}
                >
                  <Text style={styles.recallQuickText}>Custom</Text>
                </TouchableOpacity>
              </View>
              {recallDate ? (
                <Text style={styles.recallDateDisplay}>
                  📅 {format(new Date(recallDate), 'dd MMM yyyy, HH:mm')}
                </Text>
              ) : null}
            </View>
          )}

          {/* Save / Skip */}
          <TouchableOpacity
            style={[styles.saveBtn, saving && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={saving}
          >
            {saving ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.saveBtnText}>Save & Next →</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.skipBtn2} onPress={handleSkip}>
            <Text style={styles.skipBtnText2}>Skip this contact</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* WhatsApp no-answer prompt */}
      <Modal visible={showWhatsappModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.waModalEmoji}>💬</Text>
            <Text style={styles.modalTitle}>Send WhatsApp Message?</Text>
            <Text style={styles.waModalBody}>
              {whatsappContact} didn't pick up. Send them a WhatsApp message asking for a convenient
              time to call back?
            </Text>
            <TouchableOpacity style={styles.waSendBtn} onPress={handleSendWhatsApp}>
              <Text style={styles.waSendBtnText}>📲  Open WhatsApp &amp; Send</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.waSkipBtn} onPress={handleSkipWhatsApp}>
              <Text style={styles.waSkipBtnText}>Skip — move to next contact</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Date/time modal for custom recall */}
      <Modal visible={showDateModal} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Custom Recall Date & Time</Text>
            <TextInput
              style={styles.input}
              value={recallDate}
              onChangeText={setRecallDate}
              placeholder="YYYY-MM-DDTHH:MM"
              autoCapitalize="none"
            />
            <Text style={styles.modalHint}>Format: 2024-12-31T14:30</Text>
            <TouchableOpacity
              style={styles.modalBtn}
              onPress={() => setShowDateModal(false)}
            >
              <Text style={styles.modalBtnText}>Confirm</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f8fafc' },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  doneEmoji: { fontSize: 56, marginBottom: 16 },
  doneTitle: { fontSize: 24, fontWeight: '700', color: '#111827' },
  doneSubtitle: { fontSize: 15, color: '#6b7280', marginTop: 8, textAlign: 'center' },
  backBtn: {
    marginTop: 24, backgroundColor: '#4f46e5', borderRadius: 12,
    paddingHorizontal: 24, paddingVertical: 14,
  },
  backBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },

  // Contact card
  contactCard: {
    margin: 16, backgroundColor: '#fff', borderRadius: 16, padding: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08, shadowRadius: 8, elevation: 3,
  },
  attemptBadge: {
    alignSelf: 'flex-start', backgroundColor: '#eef2ff', paddingHorizontal: 10,
    paddingVertical: 4, borderRadius: 20, marginBottom: 12,
  },
  attemptBadgeText: { fontSize: 12, color: '#4f46e5', fontWeight: '600' },
  contactName: { fontSize: 22, fontWeight: '700', color: '#111827', marginBottom: 4 },
  contactPhone: { fontSize: 17, color: '#4f46e5', fontWeight: '500', fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' },
  remarksBox: {
    marginTop: 14, backgroundColor: '#f9fafb', borderRadius: 10, padding: 12,
    borderLeftWidth: 3, borderLeftColor: '#6366f1',
  },
  remarksLabel: { fontSize: 11, fontWeight: '600', color: '#6b7280', textTransform: 'uppercase', marginBottom: 4, letterSpacing: 0.5 },
  remarksText: { fontSize: 14, color: '#374151' },
  historyBox: { marginTop: 12, backgroundColor: '#f9fafb', borderRadius: 10, padding: 12 },
  historyItem: { marginTop: 8 },
  historyMeta: { fontSize: 12, color: '#6b7280', fontWeight: '500' },
  historyRemarks: { fontSize: 13, color: '#374151', marginTop: 2 },

  // Actions (ready phase)
  actions: { paddingHorizontal: 16, gap: 10 },
  callBtn: {
    backgroundColor: '#16a34a', borderRadius: 14, padding: 20,
    alignItems: 'center',
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  callBtnText: { color: '#fff', fontSize: 20, fontWeight: '700' },
  secondaryActions: { flexDirection: 'row', gap: 10 },
  skipBtn: {
    flex: 1, backgroundColor: '#f3f4f6', borderRadius: 12,
    padding: 14, alignItems: 'center',
  },
  skipBtnText: { color: '#374151', fontSize: 14, fontWeight: '600' },
  completeBtn: {
    flex: 1, backgroundColor: '#dcfce7', borderRadius: 12,
    padding: 14, alignItems: 'center',
  },
  completeBtnText: { color: '#166534', fontSize: 14, fontWeight: '600' },
  logOnlyBtn: { alignItems: 'center', paddingVertical: 12 },
  logOnlyBtnText: { color: '#6b7280', fontSize: 14, textDecorationLine: 'underline' },

  // Log form
  logForm: { paddingHorizontal: 16, paddingTop: 4 },
  logTitle: { fontSize: 18, fontWeight: '700', color: '#111827', marginBottom: 16 },
  fieldLabel: { fontSize: 13, fontWeight: '600', color: '#374151', marginBottom: 8 },
  outcomesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  outcomeBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10,
    backgroundColor: '#f3f4f6', borderWidth: 1.5, borderColor: '#e5e7eb',
  },
  outcomeBtnActive: { backgroundColor: '#eef2ff', borderColor: '#6366f1' },
  outcomeEmoji: { fontSize: 16 },
  outcomeBtnText: { fontSize: 13, color: '#374151', fontWeight: '500' },
  outcomeBtnTextActive: { color: '#4f46e5' },
  textArea: {
    borderWidth: 1, borderColor: '#d1d5db', borderRadius: 10,
    padding: 12, fontSize: 14, color: '#111827', marginBottom: 14,
    minHeight: 90, textAlignVertical: 'top', backgroundColor: '#fff',
  },
  input: {
    borderWidth: 1, borderColor: '#d1d5db', borderRadius: 10,
    padding: 12, fontSize: 14, color: '#111827', marginBottom: 14, backgroundColor: '#fff',
  },
  recallToggle: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  checkbox: {
    width: 20, height: 20, borderRadius: 5, borderWidth: 2,
    borderColor: '#d1d5db', justifyContent: 'center', alignItems: 'center',
  },
  checkboxChecked: { backgroundColor: '#4f46e5', borderColor: '#4f46e5' },
  recallSection: { marginBottom: 16 },
  recallQuick: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  recallQuickBtn: {
    paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#eef2ff',
    borderRadius: 20,
  },
  recallQuickText: { fontSize: 13, color: '#4f46e5', fontWeight: '500' },
  recallDateDisplay: { fontSize: 13, color: '#374151', fontWeight: '500' },
  saveBtn: {
    backgroundColor: '#4f46e5', borderRadius: 14, padding: 18,
    alignItems: 'center', marginTop: 4,
    shadowColor: '#4f46e5', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  saveBtnDisabled: { opacity: 0.6 },
  saveBtnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  skipBtn2: { alignItems: 'center', paddingVertical: 14 },
  skipBtnText2: { color: '#6b7280', fontSize: 14, textDecorationLine: 'underline' },

  // Date modal
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#fff', borderTopLeftRadius: 20, borderTopRightRadius: 20,
    padding: 24, paddingBottom: 36,
  },
  modalTitle: { fontSize: 17, fontWeight: '600', color: '#111827', marginBottom: 16 },
  modalHint: { fontSize: 12, color: '#6b7280', marginBottom: 16, marginTop: -8 },
  modalBtn: {
    backgroundColor: '#4f46e5', borderRadius: 12, padding: 14, alignItems: 'center',
  },
  modalBtnText: { color: '#fff', fontSize: 15, fontWeight: '600' },

  // WhatsApp no-answer modal
  waModalEmoji: { fontSize: 40, textAlign: 'center', marginBottom: 8 },
  waModalBody: {
    fontSize: 15, color: '#374151', textAlign: 'center',
    marginBottom: 24, lineHeight: 22,
  },
  waSendBtn: {
    backgroundColor: '#25D366', borderRadius: 14, padding: 16,
    alignItems: 'center', marginBottom: 12,
    shadowColor: '#25D366', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  waSendBtnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  waSkipBtn: { alignItems: 'center', paddingVertical: 10 },
  waSkipBtnText: { color: '#6b7280', fontSize: 14, textDecorationLine: 'underline' },
});
