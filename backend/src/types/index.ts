export interface Campaign {
  id: string;
  user_id: string;
  campaign_name: string;
  created_at: string;
}

export interface Contact {
  id: string;
  campaign_id: string;
  name: string;
  phone_number: string;
  original_remarks: string | null;
  status: 'pending' | 'called' | 'in_progress' | 'completed' | 'skipped';
  follow_up_at: string | null;
  sort_order: number;
  created_at: string;
}

export interface CallAttempt {
  id: string;
  contact_id: string;
  agent_id: string | null;
  attempt_number: number;
  outcome: 'connected' | 'no_answer' | 'busy' | 'wrong_number' | 'callback' | 'completed';
  remarks: string | null;
  call_date: string;
  duration_seconds: number | null;
  follow_up_at: string | null;
  created_at: string;
}

export interface ContactRow {
  name: string;
  phone: string;
  remarks: string;
}

// Request body types
export interface CreateCampaignBody {
  campaign_name: string;
  contacts: ContactRow[];
}

export interface CreateCallAttemptBody {
  outcome: CallAttempt['outcome'];
  remarks?: string;
  duration_seconds?: number;
  follow_up_at?: string;
}

export interface UpdateContactStatusBody {
  status: Contact['status'];
  follow_up_at?: string;
}
