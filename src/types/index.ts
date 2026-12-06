export type Language = 'en' | 'rw';

export type UserRole = 'client' | 'worker' | 'receptionist' | 'manager' | 'agent';

export type JobStatus =
  | 'Assigned'
  | 'Quoted'
  | 'Paid'
  | 'In progress'
  | 'Rejected'
  | 'Client review'
  | 'Awaiting Approval'
  | 'Needs Corrections'
  | 'Approved'
  | 'Finished'
  | 'Printed'
  | 'Delivered';

export interface WebsiteFooterLink {
  id: string;
  label_en: string;
  label_rw: string;
  target: string;
}

export interface WebsiteSocialLink {
  id: string;
  platform: 'instagram' | 'facebook' | 'youtube' | 'tiktok' | 'x' | 'linkedin' | 'website';
  label: string;
  url: string;
}

export interface OrgChartNode {
  id: string;
  title_en: string;
  title_rw: string;
  subtitle_en?: string;
  subtitle_rw?: string;
  description_en?: string;
  description_rw?: string;
  node_type: 'executive' | 'department' | 'role';
  parent_id: string | null;
  sort_order: number;
  style_variant?: 'forest' | 'emerald' | 'gold' | 'slate';
  is_visible: boolean;
}

export interface OrgChartConfig {
  enabled: boolean;
  title_en: string;
  title_rw: string;
  subtitle_en: string;
  subtitle_rw: string;
  nodes: OrgChartNode[];
}

export type DynamicSectionType =
  | 'heading_description'
  | 'rich_text'
  | 'image_text'
  | 'full_width_image'
  | 'image_gallery'
  | 'service_grid'
  | 'portfolio'
  | 'promotional_banner'
  | 'announcement_carousel'
  | 'org_chart'
  | 'contact_info'
  | 'faq'
  | 'cta'
  | 'testimonials'
  | 'achievements';

export interface WebsiteSection {
  id: string;
  type: DynamicSectionType;
  title_en: string;
  title_rw: string;
  subtitle_en?: string;
  subtitle_rw?: string;
  body_en?: string;
  body_rw?: string;
  image_url?: string;
  gallery_urls?: string[];
  items?: Array<{ title_en: string; title_rw: string; desc_en: string; desc_rw: string; tag?: string }>;
  cta_label_en?: string;
  cta_label_rw?: string;
  cta_target?: string;
  style: {
    theme: 'forest' | 'light' | 'cream' | 'dark';
    align: 'left' | 'center';
    spacing: 'compact' | 'normal' | 'spacious';
    imagePosition: 'left' | 'right';
  };
  sort_order: number;
  is_visible: boolean;
}

export interface WebsiteVersion {
  id: string;
  label: string;
  published_by_name: string | null;
  created_at: number;
}

export interface WebsiteConfig {
  description_en: string;
  description_rw: string;
  about_en: string;
  about_rw: string;
  vision_en: string;
  vision_rw: string;
  mission_en: string;
  mission_rw: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  maps_url: string;
  opening_hours: string;
  working_days: string;
  show_catalog_services: boolean;
  show_quick_links: boolean;
  quick_links: WebsiteFooterLink[];
  social_links: WebsiteSocialLink[];
  legal_copyright: string;
  legal_privacy_en: string;
  legal_privacy_rw: string;
  legal_terms_en: string;
  legal_terms_rw: string;
  org_chart?: OrgChartConfig;
  dynamic_sections?: WebsiteSection[];
  draft_sections?: WebsiteSection[] | null;
  draft_org_chart?: OrgChartConfig | null;
  hero_badge_en?: string;
  hero_badge_rw?: string;
  hero_title_en?: string;
  hero_title_rw?: string;
  hero_subtitle_en?: string;
  hero_subtitle_rw?: string;
  max_upload_mb?: number;
  allowed_file_types?: string;
}

export interface PromotionStyleConfig {
  layout: 'editorial' | 'minimal' | 'split' | 'spotlight';
  bgColor: string;
  textColor: string;
  accentColor: string;
  fontScale: 'compact' | 'normal' | 'large';
  imagePosition: 'right' | 'left' | 'background';
  textAlign: 'left' | 'center';
  cornerRadius: 'sharp' | 'rounded' | 'soft';
}

export interface PromotionAnimationConfig {
  preset: 'slide' | 'fade' | 'crossfade' | 'zoom';
  autoplay: boolean;
  durationMs: number;
  transitionMs: number;
  expandOnHover: boolean;
  expandOnClick: boolean;
  advanceOnHover: boolean;
  pauseWhileReading: boolean;
  showControls: boolean;
  showIndicators: boolean;
}

export interface CompanyInfo {
  id: string;
  name: string;
  slug: string;
  tagline_en: string;
  tagline_rw: string;
  location: string;
  momo_pay_code?: string;
  airtel_pay_code?: string;
  fallback_phone?: string;
  edit_window_minutes: number;
  ai_enabled: number;
  design_cover_url?: string | null;
  cinema_cover_url?: string | null;
  strict_login_only?: number;
  reminder_lead_hours?: number;
  website_config?: WebsiteConfig | null;
}

export interface PromotionItem {
  id: string;
  eyebrow_en: string;
  eyebrow_rw: string;
  headline_en: string;
  headline_rw: string;
  highlight_text: string;
  announcement_en: string;
  announcement_rw: string;
  full_description_en?: string | null;
  full_description_rw?: string | null;
  cta_label_en: string;
  cta_label_rw: string;
  cta_destination?: 'department' | 'catalog_item' | 'direct_chat' | 'url';
  cta_target_value?: string | null;
  target_department: 'design' | 'studio';
  banner_image_url: string;
  is_active: number;
  sort_order: number;
  starts_at?: number | null;
  expires_at?: number | null;
  style_config?: PromotionStyleConfig | null;
  animation_config?: PromotionAnimationConfig | null;
  created_at: number;
}

export type AgentModuleKey =
  | 'customer_management'
  | 'job_card_management'
  | 'studio_management'
  | 'financial_management'
  | 'employee_management'
  | 'website_management'
  | 'ai_management'
  | 'reporting';

export type AgentActionKey =
  | 'view'
  | 'create'
  | 'edit'
  | 'approve'
  | 'assign'
  | 'deliver'
  | 'record_payment'
  | 'publish'
  | 'export'
  | 'archive';

export interface AgentModulePermission {
  enabled: boolean;
  actions: Partial<Record<AgentActionKey, boolean>>;
}

export interface AgentPermissionSet {
  user_id: string;
  company_id?: string;
  assigned_department: 'all' | 'studio' | 'design' | 'other' | 'service';
  notes?: string | null;
  modules: Record<AgentModuleKey, AgentModulePermission>;
  scope?: {
    departments?: Array<'studio' | 'design' | 'other'>;
    departmentOnly?: boolean;
    assignedChatsOnly?: boolean;
    allowPastReportsEdit?: boolean;
  };
  updated_by_id?: string;
  updated_at?: number;
}

export interface PermissionAuditLog {
  id: string;
  target_user_id: string;
  target_user_name?: string;
  actor_id: string;
  actor_name: string;
  action: string;
  previous_json: string;
  new_json: string;
  created_at: number;
}

export interface UserProfile {
  id: string;
  company_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  auth_provider: 'password' | 'google' | 'walkin';
  role: UserRole;
  worker_category_id: string | null;
  worker_category_name?: string | null;
  desk_focus: 'studio' | 'design' | 'both' | null;
  is_available: number;
  is_locked: number;
  avatar_url?: string | null;
  preferred_language?: Language;
  theme_preference?: 'dark' | 'light';
  notify_email?: number;
  notify_sound?: number;
  notify_job_updates?: number;
  last_seen_at?: number | null;
  last_login_at?: number | null;
  is_online?: boolean;
  agent_permissions?: AgentPermissionSet | null;
}

export interface CatalogItem {
  id: string;
  slug: string;
  department: 'design' | 'studio';
  title_en: string;
  title_rw: string;
  category_en: string;
  category_rw: string;
  description_en: string;
  description_rw: string;
  specs_en: string;
  specs_rw: string;
  turnaround_en: string;
  turnaround_rw: string;
  image_url: string;
}

export interface ChatThread {
  id: string;
  company_id: string;
  chat_type: 'client_reception' | 'workmate';
  title: string;
  client_id: string | null;
  client_name?: string | null;
  client_phone?: string | null;
  client_email?: string | null;
  client_avatar_url?: string | null;
  catalog_item_id: string | null;
  item_title_en?: string | null;
  item_title_rw?: string | null;
  item_image_url?: string | null;
  is_walkin: number;
  job_card_id?: string | null;
  is_private_job?: number;
  is_default_group?: number;
  is_archived?: number;
  allow_worker_posts?: number;
  participant_count?: number;
  unread_count?: number;
  last_message_preview?: string | null;
  last_message_at: number;
}

export interface AttachmentItem {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  attachment_kind: 'general' | 'payment_proof' | 'design_proof' | 'final_delivery' | 'voice_note' | 'field_work';
  download_token: string;
  download_url?: string;
  expires_at: number;
}

export interface MessageReadReceiptItem {
  user_id: string;
  user_name: string;
  user_role: string;
  avatar_url?: string | null;
  delivered_at: number | null;
  read_at: number | null;
}

export interface JobCard {
  id: string;
  job_number: string;
  card_type: 'design' | 'photography' | 'custom';
  service_item_id?: string | null;
  chat_id: string | null;
  workmate_chat_id: string | null;
  client_id: string | null;
  client_name: string;
  client_phone?: string | null;
  receptionist_id: string;
  receptionist_name?: string | null;
  assigned_worker_id: string | null;
  assigned_worker_name?: string | null;
  assigned_worker_category?: string | null;
  status: JobStatus;
  rejection_reason: string | null;
  is_urgent: number;
  priority?: 'low' | 'normal' | 'high' | 'urgent';
  job_date: string;
  deadline_date?: string | null;
  job_title: string;
  size_spec: string | null;
  quantity_spec?: string | null;
  requirements?: string | null;
  offered_time: string | null;
  due_time: string | null;
  description: string | null;
  photo_count: number | null;
  completed_by_id?: string | null;
  completion_notes?: string | null;
  completion_attachments?: AttachmentItem[];
  review_status?: 'none' | 'pending' | 'approved' | 'corrections_requested';
  reviewed_by_id?: string | null;
  reviewed_at?: number | null;
  review_notes?: string | null;
  agreed_price_rwf?: number;
  amount_paid_rwf?: number;
  balance_rwf?: number;
  payment_status?: 'paid' | 'partial' | 'unpaid' | 'price_pending';
  payment_code?: string;
  finished_at: number | null;
  created_at: number;
}

export interface ChatMessage {
  id: string;
  chat_id: string;
  sender_id: string | null;
  sender_name: string;
  sender_role: string;
  message_type:
    | 'text'
    | 'link'
    | 'attachment_batch'
    | 'voice_note'
    | 'job_card'
    | 'design_proof'
    | 'payment_proof'
    | 'final_delivery'
    | 'ai_reply'
    | 'system_notice';
  body: string;
  attachments?: AttachmentItem[];
  jobCard?: JobCard | null;
  audio_duration_sec?: number | null;
  delivered_at?: number | null;
  read_at?: number | null;
  receipt_summary?: {
    total_recipients: number;
    read_count: number;
    delivered_count: number;
  };
  is_ai: number;
  edited_at: number | null;
  created_at: number;
}

export interface AiChatSummary {
  shortSummary: string;
  mainRequirements: string[];
  instructionsAndDeadlines: string[];
  pendingQuestions: string[];
  urgencyLevel: 'low' | 'normal' | 'high';
  generatedAt: number;
}

export interface WorkerCategory {
  id: string;
  name: string;
  job_card_template: 'design' | 'photography' | 'custom';
}

export interface StaffMember {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatar_url?: string | null;
  role: UserRole;
  worker_category_id: string | null;
  worker_category_name: string | null;
  job_card_template: string | null;
  desk_focus: 'studio' | 'design' | 'both' | null;
  is_available: number;
  is_locked: number;
  is_online?: boolean;
  last_seen_at?: number | null;
  active_jobs_count?: number;
  agent_permissions?: AgentPermissionSet | null;
}

export interface RecipientOption {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  role: UserRole;
  worker_category_name: string | null;
  is_available: number;
  is_online: boolean;
  last_activity_at: number;
  existing_chat_id: string | null;
}

export interface NotificationItem {
  id: string;
  kind: string;
  category?: string | null;
  entity_type?: string | null;
  entity_id?: string | null;
  title: string;
  body: string;
  link_chat_id: string | null;
  link_job_id: string | null;
  is_read: number;
  created_at: number;
}

export interface PaymentRecord {
  id: string;
  job_card_id: string;
  provider: 'momo' | 'airtel' | 'bank' | 'cash';
  transaction_ref: string;
  amount_rwf: number;
  verification_source: 'webhook' | 'manual';
  status: 'pending' | 'verified' | 'failed';
  verified_at: number | null;
  created_at: number;
}

export interface FieldEntry {
  id: string;
  report_ref?: string | null;
  worker_id: string;
  worker_name: string;
  worker_category_name?: string | null;
  department?: 'studio' | 'design';
  work_date: string;
  location: string;
  client_or_event: string;
  work_type?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  duration_minutes?: number | null;
  field_status?: 'Successfully Completed' | 'Partially Completed' | 'Not Completed';
  images_captured: number;
  videos_captured: number;
  tasks_performed?: string | null;
  quantity_spec?: string | null;
  production_details?: string | null;
  notes: string | null;
  comments_experience?: string | null;
  attachments?: AttachmentItem[];
  status: 'pending' | 'approved' | 'flagged';
  manager_note: string | null;
  created_at: number;
}

export interface StudioTransaction {
  id: string;
  tx_ref: string;
  tx_date: string;
  tx_datetime: string;
  expected_delivery_datetime?: string | null;
  client_id: string | null;
  client_name: string;
  client_phone?: string | null;
  photographer_id: string;
  photographer_name?: string;
  receptionist_id: string;
  receptionist_name?: string;
  service_type: string;
  photos_captured: number;
  photos_to_deliver?: number | null;
  photos_delivered: number;
  agreed_price_rwf: number;
  amount_paid_rwf: number;
  balance_rwf: number;
  payment_status?: 'paid' | 'partial' | 'unpaid';
  payment_method: 'cash' | 'momo' | 'airtel' | 'bank';
  payment_reference: string | null;
  notes: string | null;
  status: string;
  is_reversed: number;
  reversed_reason: string | null;
  created_at: number;
  updated_at?: number | null;
  photo_task_id?: string | null;
  photo_task_status?: PhotoTaskStatus | null;
}

export type PhotoTaskStatus =
  | 'Pending Editing'
  | 'Editing'
  | 'Editing Completed'
  | 'Awaiting Upload'
  | 'Ready for Delivery'
  | 'Delivered';

export interface PhotoTask {
  id: string;
  company_id: string;
  studio_transaction_id: string;
  tx_ref: string;
  client_id: string | null;
  client_name: string;
  client_phone: string | null;
  service_type: string;
  photos_captured: number;
  photos_to_deliver: number | null;
  session_datetime: string;
  expected_delivery_datetime: string;
  photographer_id: string | null;
  photographer_name?: string | null;
  claimed_by_id: string | null;
  claimed_by_name?: string | null;
  reception_chat_id: string | null;
  upload_link_url: string | null;
  status: PhotoTaskStatus;
  delivered_attachments?: AttachmentItem[];
  attachments?: AttachmentItem[];
  delivery_method: 'physical_disk' | 'physical_flash' | 'physical_other' | 'digital_link' | 'other' | null;
  delivery_notes: string | null;
  editing_completed_at: number | null;
  completed_by_id: string | null;
  completed_by_name?: string | null;
  completion_notes: string | null;
  delivered_at: number | null;
  delivered_by_id: string | null;
  delivered_by_name?: string | null;
  is_overdue: boolean;
  payment_status?: string | null;
  agreed_price_rwf?: number;
  amount_paid_rwf?: number;
  balance_rwf?: number;
  payment_method?: string | null;
  session_notes?: string | null;
  created_at: number;
  updated_at: number;
}

export interface CustomerPayment {
  id: string;
  source_type: 'studio_transaction' | 'job_card' | 'other_service';
  source_id: string;
  source_ref: string;
  client_id: string | null;
  client_name: string;
  client_phone: string | null;
  department: 'studio' | 'design' | 'other';
  agreed_amount_rwf: number;
  amount_rwf: number;
  payment_method: 'cash' | 'momo' | 'airtel' | 'bank';
  payment_reference: string | null;
  payment_date: string;
  payment_datetime: string;
  recorded_by_id: string;
  recorded_by_name?: string | null;
  notes: string | null;
  is_voided: number;
  created_at: number;
}

export interface BalanceDueItem {
  source_type: 'studio_transaction' | 'job_card' | 'other_service';
  source_id: string;
  source_ref: string;
  department: 'studio' | 'design' | 'other';
  service_title: string;
  order_date: string;
  due_datetime?: string | null;
  is_overdue: boolean;
  client_id: string | null;
  client_name: string;
  client_phone: string | null;
  agreed_rwf: number;
  paid_rwf: number;
  balance_rwf: number;
  payment_status: 'paid' | 'unpaid' | 'partial' | 'price_pending';
  workflow_status: string;
  staff_name?: string | null;
  chat_id?: string | null;
  payments: CustomerPayment[];
}

export interface BalanceDueCustomerGroup {
  customer_key: string;
  client_id: string | null;
  client_name: string;
  client_phone: string | null;
  total_agreed_rwf: number;
  total_paid_rwf: number;
  total_balance_rwf: number;
  items_count: number;
  chat_id?: string | null;
  items: BalanceDueItem[];
}

export interface BalanceDueSummary {
  totals: {
    totalDueRwf: number;
    studioDueRwf: number;
    designDueRwf: number;
    otherDueRwf: number;
    customersCount: number;
    itemsCount: number;
  };
  items: BalanceDueItem[];
  customers: BalanceDueCustomerGroup[];
}

export interface ContractorCategory {
  id: string;
  name: string;
  description: string | null;
  is_active: number;
}

export interface Contractor {
  id: string;
  name: string;
  phone: string;
  alt_contact: string | null;
  category_id: string | null;
  category_name?: string | null;
  specialization: string;
  services_provided: string;
  location: string | null;
  working_arrangements: string | null;
  notes: string | null;
  is_active: number;
  created_at: number;
  total_jobs?: number;
  total_fees_rwf?: number;
  total_paid_rwf?: number;
  total_payable_rwf?: number;
}

export interface ContractorPayment {
  id: string;
  other_service_id: string;
  contractor_id: string | null;
  contractor_name: string;
  tx_ref?: string;
  service_description?: string;
  amount_rwf: number;
  payment_method: 'cash' | 'momo' | 'airtel' | 'bank';
  payment_reference: string | null;
  payment_date: string;
  payment_datetime: string;
  recorded_by_id: string;
  recorded_by_name?: string | null;
  notes: string | null;
  created_at: number;
}

export interface OtherServiceTransaction {
  id: string;
  tx_ref: string;
  work_date: string;
  client_id: string | null;
  client_name: string | null;
  client_phone: string | null;
  service_description: string;
  is_expense_only: number;
  contractor_id: string | null;
  contractor_type: 'registered' | 'unregistered';
  contractor_name: string;
  contractor_phone: string | null;
  contractor_specialization: string | null;
  resolved_contractor_name?: string | null;
  category_name?: string | null;
  agreed_customer_rwf: number;
  customer_paid_rwf: number;
  customer_balance_rwf: number;
  customer_payment_method: 'cash' | 'momo' | 'airtel' | 'bank' | null;
  agreed_contractor_fee_rwf: number;
  contractor_paid_rwf: number;
  contractor_balance_rwf: number;
  contractor_payment_method: 'cash' | 'momo' | 'airtel' | 'bank' | null;
  other_expenses_rwf: number;
  expected_margin_rwf: number;
  net_cash_contribution_rwf: number;
  notes: string | null;
  recorded_by_id: string;
  recorded_by_name?: string | null;
  is_reversed: number;
  reversed_reason: string | null;
  created_at: number;
  contractor_payments?: ContractorPayment[];
}

export interface AiConfig {
  company_id: string;
  is_enabled: boolean | number;
  mascot_animation: boolean | number;
  tone_style: 'professional_concise' | 'warm_client' | 'executive_brief';
  company_instructions: string | null;
  supported_languages: string[];
  capabilities: {
    chat: boolean;
    translation: boolean;
    jobCardExtraction: boolean;
    mockupStudio: boolean;
    voiceTranscription: boolean;
    voiceTts: boolean;
    businessReporting: boolean;
  };
  module_access: {
    studio: boolean;
    design: boolean;
    otherServices: boolean;
    balances: boolean;
    contractors: boolean;
    fieldWork: boolean;
  };
  daily_request_limit: number;
  daily_token_budget: number;
  gemini_configured?: boolean;
}

export interface AiQuickAction {
  id: string;
  role_scope: 'receptionist' | 'designer' | 'photographer' | 'manager' | 'agent' | 'all';
  label_en: string;
  label_rw: string;
  instruction_prompt: string;
  action_type: 'chat' | 'extract_job_card' | 'mockup' | 'translate' | 'report';
  sort_order: number;
  is_enabled: number;
}

export interface AiKnowledgeArticle {
  id: string;
  category: string;
  title: string;
  content: string;
  is_active: number;
  updated_at: number;
}

export interface AiChatMessage {
  id: string;
  conversation_id?: string;
  role: 'user' | 'assistant';
  content: string;
  model_used?: string | null;
  action_key?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: number;
}

export interface MessageTemplate {
  id: string;
  category: string;
  title_en: string;
  title_rw: string;
  body_en: string;
  body_rw: string;
  is_active: number;
  sort_order: number;
}

export interface ActivityLog {
  id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  summary: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  metadata_json: string | null;
  created_at: number;
}

export interface TodayOverviewPayload {
  kigaliToday: string;
  nowIso: string;
  counts: {
    urgentJobs: number;
    overdueJobs: number;
    awaitingApproval: number;
    undeliveredPhotos: number;
    overduePhotos: number;
    unreadClientThreads: number;
    totalCustomerBalancesDueRwf: number;
    contractorPayablesRwf: number;
  };
  urgentJobs: JobCard[];
  overdueJobs: JobCard[];
  awaitingApproval: JobCard[];
  undeliveredPhotos: PhotoTask[];
  unreadClientThreads: ChatThread[];
  balancesDue: Array<{
    source_type: 'studio_transaction' | 'job_card' | 'other_service';
    source_id: string;
    source_ref: string;
    client_name: string;
    balance_rwf: number;
    order_date: string;
  }>;
}

export interface ReportCorrectionLog {
  id: string;
  target_type: 'studio_transaction' | 'daily_report';
  target_id: string;
  report_date: string;
  department: string;
  requested_by_name?: string;
  authorized_by_name?: string;
  reason: string;
  previous_json: string;
  corrected_json: string;
  created_at: number;
}

export interface SavedDailyReport {
  id: string;
  report_date: string;
  department: 'studio' | 'design' | 'other';
  receptionist_id: string;
  receptionist_name?: string;
  cash_rwf: number;
  momo_rwf: number;
  airtel_rwf: number;
  bank_rwf: number;
  expenses_rwf: number;
  notes: string | null;
  exported_pdf_at: number | null;
  created_at: number;
}

export interface DailyReportPayload {
  date: string;
  endDate?: string;
  kigaliToday: string;
  isLockedForReceptionist: boolean;
  department: 'studio' | 'design' | 'other';
  jobs: JobCard[];
  fieldEntries: FieldEntry[];
  studioTransactions: StudioTransaction[];
  otherServiceTransactions?: OtherServiceTransaction[];
  laterPaymentsCollectedToday?: CustomerPayment[];
  laterPaymentsTotalTodayRwf?: number;
  studioSummary: {
    customersServed: number;
    sessionsCount: number;
    photosCaptured: number;
    photosDelivered: number;
    agreedRevenueRwf: number;
    receivedRwf: number;
    balanceRwf: number;
    byMethod: {
      cash: number;
      momo: number;
      airtel: number;
      bank: number;
    };
  };
  otherSummary?: {
    transactionsCount: number;
    agreedCustomerRwf: number;
    customerReceivedRwf: number;
    customerBalanceRwf: number;
    agreedContractorFeeRwf: number;
    contractorPaidRwf: number;
    contractorPayableRwf: number;
    otherExpensesRwf: number;
    expectedMarginRwf: number;
    netCashContributionRwf: number;
  };
  verifiedPayments: Array<{ provider: string; total: number }>;
  savedReport: SavedDailyReport | null;
  correctionLogs?: ReportCorrectionLog[];
}

export interface DepartmentAnalyticsPayload {
  period: string;
  startDate: string;
  endDate: string;
  overview: {
    agreedRevenueRwf: number;
    receivedRevenueRwf: number;
    outstandingBalanceRwf: number;
    expensesRwf: number;
    netIncomeRwf: number;
    contractorPayablesRwf?: number;
    totalJobs: number;
    totalStudioTransactions: number;
    totalOtherTransactions?: number;
    totalCustomersServed: number;
  };
  studio: {
    agreedRevenueRwf: number;
    receivedRevenueRwf: number;
    outstandingBalanceRwf: number;
    expensesRwf: number;
    transactionsCount: number;
    jobsCount: number;
    completedJobsCount: number;
    pendingJobsCount: number;
    photosCaptured: number;
    photosDelivered: number;
    fieldEntriesCount: number;
    paymentBreakdown: Record<'cash' | 'momo' | 'airtel' | 'bank', number>;
    staffBreakdown: Array<{
      id: string;
      name: string;
      is_online: boolean;
      transactions_count: number;
      photos_captured: number;
      photos_delivered: number;
      agreed_rwf: number;
      received_rwf: number;
      jobs_assigned: number;
      jobs_completed: number;
      field_entries: number;
    }>;
  };
  design: {
    agreedRevenueRwf: number;
    receivedRevenueRwf: number;
    outstandingBalanceRwf: number;
    expensesRwf: number;
    jobsCount: number;
    completedJobsCount: number;
    pendingJobsCount: number;
    awaitingApprovalCount: number;
    rejectedCount: number;
    paymentBreakdown: Record<'cash' | 'momo' | 'airtel' | 'bank', number>;
    staffBreakdown: Array<{
      id: string;
      name: string;
      is_online: boolean;
      jobs_assigned: number;
      jobs_completed: number;
      jobs_pending: number;
      awaiting_approval: number;
      field_entries: number;
    }>;
  };
  other?: {
    transactionsCount: number;
    agreedCustomerRwf: number;
    customerReceivedRwf: number;
    customerBalanceRwf: number;
    agreedContractorFeeRwf: number;
    contractorPaidRwf: number;
    contractorPayableRwf: number;
    totalPayablesOverallRwf?: number;
    otherExpensesRwf: number;
    expectedMarginRwf: number;
    netCashContributionRwf: number;
    paymentBreakdown?: Record<'cash' | 'momo' | 'airtel' | 'bank', number>;
    contractorBreakdown: Array<{
      contractor_id: string | null;
      contractor_name: string;
      specialization: string;
      jobs_count: number;
      agreed_fee_rwf: number;
      paid_rwf: number;
      balance_payable_rwf: number;
    }>;
  };
  dailyTrend: Array<{
    date: string;
    label: string;
    studioReceivedRwf: number;
    designReceivedRwf: number;
    otherReceivedRwf?: number;
    studioJobs: number;
    designJobs: number;
    customersCount: number;
  }>;
  jobStatusDistribution: Array<{ status: string; count: number }>;
  paymentMethodBreakdown: Array<{ method: string; amountRwf: number }>;
}

export interface ManagerOverviewPayload {
  period: string;
  jobPerformance: {
    received: number;
    finished: number;
    inProgress: number;
    awaitingApproval: number;
    rejected: number;
    urgent: number;
    deadlinesMet: number;
    deadlinesMissed: number;
    totalAgreedRwf: number;
    totalPaidRwf: number;
    totalBalanceRwf: number;
  };
  series: Array<{
    date: string;
    label: string;
    received: number;
    finished: number;
    revenueRwf: number;
  }>;
  receptionPerformance: {
    totalClientThreads: number;
    avgWaitMinutes: number;
    awaitingReplyCount: number;
    receptionists: Array<{
      id: string;
      name: string;
      email: string;
      desk_focus: string | null;
      is_locked: number;
      is_online?: boolean;
      jobs_created: number;
      messages_sent: number;
    }>;
    reviews: Array<{
      id: string;
      receptionist_id: string;
      receptionist_name: string;
      rating: number;
      note: string;
      created_at: number;
    }>;
  };
  traffic: {
    visitors: number;
    loginEvents: Array<{ auth_method: string; cnt: number }>;
    clientAccountsByMethod: Array<{ auth_provider: string; cnt: number }>;
  };
  fieldSummary: {
    total_entries: number;
    pending_entries: number;
    total_images: number;
    total_videos: number;
  };
  workerStats: Array<{
    id: string;
    name: string;
    category_name: string | null;
    is_available: number;
    is_locked: number;
    is_online?: boolean;
    assigned_jobs: number;
    finished_jobs: number;
    awaiting_approval_jobs?: number;
    overdue_jobs?: number;
  }>;
}

export interface AuthMethodsSummary {
  authProvider: string;
  hasPassword: boolean;
  googleLinked: boolean;
  email: string | null;
  passkeyCount: number;
  backupCodesRemaining: number;
}

export interface UserSessionItem {
  id: string;
  device_info: string;
  ip_address: string;
  last_active_at: number;
  created_at: number;
  expires_at: number;
  is_current: boolean;
}

export interface WebAuthnPasskeyItem {
  id: string;
  device_label: string;
  last_used_at: number | null;
  created_at: number;
}
