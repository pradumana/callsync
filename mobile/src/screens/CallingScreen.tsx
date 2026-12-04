import { fontFamily } from '../theme/fonts';
import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  View, Text, TouchableOpacity, StyleSheet, Linking, Alert,
  ScrollView, TextInput, Modal, Platform, ActivityIndicator,
} from 'react-native';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { RootStackParamList } from '../navigation';
import api from '../lib/api';
import { Contact, CallAttempt } from '../types';
import { format, addMinutes, addHours, addDays } from 'date-fns';
import { scheduleRecallNotification } from '../services/notifications';

/** Outcomes that trigger the WhatsApp no-answer follow-up prompt */
const WHATSAPP_TRIGGER_OUTCOMES: Array<CallAttempt['outcome']> = ['no_answer', 'busy'];

type Props = NativeStackScreenProps<RootStackParamList, 'Calling'>;
type Outcome = CallAttempt['outcome'];
type Phase = 'loading' | 'ready' | 'calling' | 'logging' | 'done' | 'error';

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

  // Active-call timer
  const [callSeconds, setCallSeconds] = useState(0);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopCallTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const startCallTimer = useCallback(() => {
    stopCallTimer();
    setCallSeconds(0);
    timerRef.current = setInterval(() => {
      setCallSeconds((s) => s + 1);
    }, 1000);
  }, [stopCallTimer]);

  // Never leave an interval running when the phase changes or on unmount
  useEffect(() => {
    if (phase !== 'calling') stopCallTimer();
  }, [phase, stopCallTimer]);

  useEffect(() => () => {
    stopCallTimer();
  }, [stopCallTimer]);

  const formatMMSS = (secs: number) =>
    `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;

  const openDialer = useCallback(async (phone: string): Promise<boolean> => {
    // Directly start the DIAL activity — do not use canOpenURL first:
    // on Android 11+ resolveActivity() is restricted by package
    // visibility unless the manifest declares <queries>, which made
    // canOpenURL('tel:…') return false even on phones with a dialer.
    // startActivity() is unaffected, so just try to open and catch.
    try {
      await Linking.openURL(`tel:${phone}`);
      return true;
    } catch {
      return false;
    }
  }, []);

  const loadNextContact = useCallback(async () => {
    setPhase('loading');
    setOutcome('connected');
    setRemarks('');
    setDuration('');
    setScheduleRecall(false);
    setRecallDate('');

    try {
      const { data, status } = await api.get(`/api/contacts/campaign/${campaignId}/next`, {
        validateStatus: (s: number) => (s >= 200 && s < 300) || s === 404,
      });
      if (status === 404) {
        setContact(null);
        setPhase('done');
      } else {
        setContact(data);
        setPhase('ready');
      }
    } catch {
      // Network/server failure is not "all done" — show a retry state
      setPhase('error');
    }
  }, [campaignId]);

  useEffect(() => {
    loadNextContact();
  }, [loadNextContact]);

  const handleCall = async () => {
    if (!contact) return;
    // Clean phone number and open dialer
    const phone = contact.phone_number.replace(/\s+/g, '').replace(/[^\d+]/g, '');
    if (!phone || phone.replace(/\D/g, '').length < 7) {
      Alert.alert('Invalid Number', 'This contact has no valid phone number. Skip or mark it complete.');
      return;
    }

    const opened = await openDialer(phone);
    if (!opened) {
      // No dialer at all (some tablets/emulators): offer manual dial or logging.
      Alert.alert(
        'No Dialer Available',
        `No phone dialer was found on this device.\n\nDial manually: ${phone}\n\nYou can also log the call without dialing.`,
        [
          { text: 'Log without calling', onPress: () => setPhase('logging') },
          { text: 'OK', style: 'cancel' },
        ]
      );
      return;
    }
    // Dialer opened — show the live call screen with a running timer
    startCallTimer();
    setPhase('calling');
  };

  /** Redial from the calling screen (keeps the session timer running). */
  const handleRedial = async () => {
    if (!contact) return;
    const phone = contact.phone_number.replace(/\s+/g, '').replace(/[^\d+]/g, '');
    const opened = await openDialer(phone);
    if (!opened) {
      Alert.alert('No Dialer Available', `Dial manually: ${phone}`);
    }
  };

  /** The agent hung up — stop the timer and move to the logging form. */
  const handleHungUp = () => {
    stopCallTimer();
    // Prefill duration with the elapsed seconds (agent can still edit it)
    if (!duration.trim()) setDuration(String(callSeconds));
    setPhase('logging');
  };

  const handleSave = async () => {
    if (!contact) return;

    // callback must always have a recall time
    if (outcome === 'callback' && (!scheduleRecall || !recallDate)) {
      Alert.alert('Recall Required', 'Please set a recall time for Callback Requested.');
      setScheduleRecall(true);
      return;
    }

    // Validate the custom recall date
    if (scheduleRecall && recallDate) {
      const d = new Date(recallDate);
      if (isNaN(d.getTime())) {
        Alert.alert('Invalid Recall Time', 'Please use the format YYYY-MM-DDTHH:MM, e.g. 2024-12-31T14:30.');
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

      // Schedule a local reminder for the recall, if one was set.
      // Fire-and-forget: a denied permission or an emulator just means
      // no reminder — the recall itself is already stored in the backend.
      if (scheduleRecall && recallDate) {
        scheduleRecallNotification(contact.name, new Date(recallDate)).catch(() => undefined);
      }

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
      // https://wa.me opens in the browser or WhatsApp directly; skip the
      // canOpenURL pre-check (same Android package-visibility pitfall).
      await Linking.openURL(whatsappUrl);
    } catch {
      Alert.alert(
        'Could Not Open Link',
        'WhatsApp does not appear to be installed on this device. The call has been logged.',
      );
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

  /** Releases the claimed contact back to the pool for other agents. The
   *  backend requeues it at the end of the campaign so this agent doesn't
   *  immediately receive it again. */
  const handleSkip = async () => {
    if (!contact) return;
    try {
      await api.patch(`/api/contacts/${contact.id}/status`, { status: 'pending' });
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
        <ActivityIndicator size="large" color="#16a34a" />
        <Text style={{ marginTop: 12, color: '#6b7280' }}>Loading next contact…</Text>
      </View>
    );
  }

  if (phase === 'error') {
    return (
      <View style={styles.center}>
        <Text style={styles.doneEmoji}>⚠️</Text>
        <Text style={styles.doneTitle}>Couldn't load contacts</Text>
        <Text style={styles.doneSubtitle}>
          Check your connection and the API URL, then try again.
        </Text>
        <TouchableOpacity style={styles.backBtn} onPress={loadNextContact}>
          <Text style={styles.backBtnText}>Retry</Text>
        </TouchableOpacity>
        <TouchableOpacity style={{ marginTop: 16 }} onPress={() => navigation.goBack()}>
          <Text style={{ color: '#6b7280', fontSize: 14, textDecorationLine: 'underline' }}>
            Back to Campaign
          </Text>
        </TouchableOpacity>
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

      {/* Live call screen (after the dialer opens) */}
      {phase === 'calling' && contact && (
        <View style={styles.callingCard}>
          <View style={styles.callingGlow}>
            <Text style={styles.callingEmoji}>📞</Text>
            <Text style={styles.callingName}>{contact.name}</Text>
            <Text style={styles.callingPhone}>{contact.phone_number}</Text>

            <View style={styles.timerChip}>
              <Text style={styles.timerChipText}>{formatMMSS(callSeconds)}</Text>
            </View>

            <Text style={styles.callingHint}>On the call now. The timer runs until you hang up.</Text>
          </View>

          <TouchableOpacity style={styles.hangupBtn} onPress={handleHungUp}>
            <Text style={styles.hangupBtnText}>📱  I&apos;ve hung up — log this call</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.redialBtn} onPress={handleRedial}>
            <Text style={styles.redialBtnText}>↻  Reconnect / Redial</Text>
          </TouchableOpacity>

          <TouchableOpacity style={styles.logOnlyBtn} onPress={handleHungUp}>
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
                onPress={() => {
                  setOutcome(o.value);
                  // callback always needs a recall — open the section automatically
                  if (o.value === 'callback') setScheduleRecall(true);
                }}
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
  doneTitle: { fontSize: 24, fontFamily: fontFamily.bold, color: '#111827' },
  doneSubtitle: { fontSize: 15, color: '#6b7280', marginTop: 8, textAlign: 'center' },
  backBtn: {
    marginTop: 24, backgroundColor: '#16a34a', borderRadius: 12,
    paddingHorizontal: 24, paddingVertical: 14,
  },
  backBtnText: { color: '#fff', fontSize: 15, fontFamily: fontFamily.semibold },

  // Contact card
  contactCard: {
    margin: 16, backgroundColor: '#fff', borderRadius: 16, padding: 20,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08, shadowRadius: 8, elevation: 3,
  },
  attemptBadge: {
    alignSelf: 'flex-start', backgroundColor: '#dcfce7', paddingHorizontal: 10,
    paddingVertical: 4, borderRadius: 20, marginBottom: 12,
  },
  attemptBadgeText: { fontSize: 12, color: '#16a34a', fontFamily: fontFamily.semibold },
  contactName: { fontSize: 22, fontFamily: fontFamily.bold, color: '#111827', marginBottom: 4 },
  contactPhone: { fontSize: 17, color: '#16a34a', fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace' },
  remarksBox: {
    marginTop: 14, backgroundColor: '#f9fafb', borderRadius: 10, padding: 12,
    borderLeftWidth: 3, borderLeftColor: '#16a34a',
  },
  remarksLabel: { fontSize: 11, fontFamily: fontFamily.semibold, color: '#6b7280', textTransform: 'uppercase', marginBottom: 4, letterSpacing: 0.5 },
  remarksText: { fontSize: 14, color: '#374151' },
  historyBox: { marginTop: 12, backgroundColor: '#f9fafb', borderRadius: 10, padding: 12 },
  historyItem: { marginTop: 8 },
  historyMeta: { fontSize: 12, color: '#6b7280', fontFamily: fontFamily.medium },
  historyRemarks: { fontSize: 13, color: '#374151', marginTop: 2 },

  // Live call screen
  callingCard: {
    margin: 16, backgroundColor: '#fff', borderRadius: 20, padding: 24,
    alignItems: 'center',
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08, shadowRadius: 8, elevation: 3,
  },
  callingGlow: {
    alignItems: 'center', backgroundColor: '#f0fdf4', borderRadius: 16,
    padding: 20, width: '100%', borderWidth: 1, borderColor: '#bbf7d0',
  },
  callingEmoji: { fontSize: 48, marginBottom: 8 },
  callingName: { fontSize: 24, fontFamily: fontFamily.bold, color: '#111827', textAlign: 'center' },
  callingPhone: {
    fontSize: 17, color: '#16a34a', marginTop: 4,
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
  },
  timerChip: {
    marginTop: 18, backgroundColor: '#16a34a', borderRadius: 14,
    paddingHorizontal: 28, paddingVertical: 12,
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35, shadowRadius: 8, elevation: 6,
  },
  timerChipText: { color: '#fff', fontSize: 32, fontFamily: fontFamily.bold, letterSpacing: 2 },
  callingHint: { fontSize: 12, color: '#6b7280', marginTop: 14, textAlign: 'center' },
  hangupBtn: {
    marginTop: 20, backgroundColor: '#16a34a', borderRadius: 14, padding: 18,
    alignItems: 'center', width: '100%',
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  hangupBtnText: { color: '#fff', fontSize: 16, fontFamily: fontFamily.semibold },
  redialBtn: {
    marginTop: 10, backgroundColor: '#f3f4f6', borderRadius: 12, padding: 12,
    alignItems: 'center', width: '100%', borderWidth: 1, borderColor: '#e5e7eb',
  },
  redialBtnText: { color: '#374151', fontSize: 14, fontFamily: fontFamily.semibold },

  // Actions (ready phase)
  actions: { paddingHorizontal: 16, gap: 10 },
  callBtn: {
    backgroundColor: '#16a34a', borderRadius: 14, padding: 20,
    alignItems: 'center',
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  callBtnText: { color: '#fff', fontSize: 20, fontFamily: fontFamily.bold },
  secondaryActions: { flexDirection: 'row', gap: 10 },
  skipBtn: {
    flex: 1, backgroundColor: '#f3f4f6', borderRadius: 12,
    padding: 14, alignItems: 'center',
  },
  skipBtnText: { color: '#374151', fontSize: 14, fontFamily: fontFamily.semibold },
  completeBtn: {
    flex: 1, backgroundColor: '#dcfce7', borderRadius: 12,
    padding: 14, alignItems: 'center',
  },
  completeBtnText: { color: '#166534', fontSize: 14, fontFamily: fontFamily.semibold },
  logOnlyBtn: { alignItems: 'center', paddingVertical: 12 },
  logOnlyBtnText: { color: '#6b7280', fontSize: 14, textDecorationLine: 'underline' },

  // Log form
  logForm: { paddingHorizontal: 16, paddingTop: 4 },
  logTitle: { fontSize: 18, fontFamily: fontFamily.bold, color: '#111827', marginBottom: 16 },
  fieldLabel: { fontSize: 13, fontFamily: fontFamily.semibold, color: '#374151', marginBottom: 8 },
  outcomesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  outcomeBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    paddingHorizontal: 12, paddingVertical: 10, borderRadius: 10,
    backgroundColor: '#f3f4f6', borderWidth: 1.5, borderColor: '#e5e7eb',
  },
  outcomeBtnActive: { backgroundColor: '#dcfce7', borderColor: '#16a34a' },
  outcomeEmoji: { fontSize: 16 },
  outcomeBtnText: { fontSize: 13, color: '#374151', fontFamily: fontFamily.medium },
  outcomeBtnTextActive: { color: '#16a34a' },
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
  checkboxChecked: { backgroundColor: '#16a34a', borderColor: '#16a34a' },
  recallSection: { marginBottom: 16 },
  recallQuick: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  recallQuickBtn: {
    paddingHorizontal: 14, paddingVertical: 8, backgroundColor: '#dcfce7',
    borderRadius: 20,
  },
  recallQuickText: { fontSize: 13, color: '#16a34a', fontFamily: fontFamily.medium },
  recallDateDisplay: { fontSize: 13, color: '#374151', fontFamily: fontFamily.medium },
  saveBtn: {
    backgroundColor: '#16a34a', borderRadius: 14, padding: 18,
    alignItems: 'center', marginTop: 4,
    shadowColor: '#16a34a', shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3, shadowRadius: 8, elevation: 6,
  },
  saveBtnDisabled: { opacity: 0.6 },
  saveBtnText: { color: '#fff', fontSize: 17, fontFamily: fontFamily.bold },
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
  modalTitle: { fontSize: 17, fontFamily: fontFamily.semibold, color: '#111827', marginBottom: 16 },
  modalHint: { fontSize: 12, color: '#6b7280', marginBottom: 16, marginTop: -8 },
  modalBtn: {
    backgroundColor: '#16a34a', borderRadius: 12, padding: 14, alignItems: 'center',
  },
  modalBtnText: { color: '#fff', fontSize: 15, fontFamily: fontFamily.semibold },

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
  waSendBtnText: { color: '#fff', fontSize: 16, fontFamily: fontFamily.bold },
  waSkipBtn: { alignItems: 'center', paddingVertical: 10 },
  waSkipBtnText: { color: '#6b7280', fontSize: 14, textDecorationLine: 'underline' },
});
