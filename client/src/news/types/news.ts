export type NewsSection = string;

export type NavSection = string;

export type EditionName = 'International' | 'London' | 'New York';

export type ArticleStatus = 'published' | 'draft' | 'archived';

export type CardTemplateId =
  | 'gradient-mint'
  | 'split-yellow'
  | 'editorial-gold'
  | 'quote-highlight'
  | 'split-flame'
  | 'white-crimson'
  | 'top-dark-split'
  | 'bbc-crimson-block'
  | 'minimal-editorial'
  | 'modern-glass-wire'
  | 'qr-crimson-frame';

export type AdminPage =
  | 'overview'
  | 'posts'
  | 'editor'
  | 'categories'
  | 'reporters'
  | 'autopost'
  | 'media'
  | 'breaking'
  | 'comments'
  | 'subscribers'
  | 'settings';

export type ReporterStatus = 'pending' | 'approved' | 'suspended';

export type IdentityDocType = 'NID Card' | 'Passport' | 'Driving License';

export interface ReporterDocuments {
  idFrontUrl?: string;
  idBackUrl?: string;
  selfieWithIdUrl?: string;
  addressDocUrl?: string;
  educationCertUrl?: string;
  cvDocUrl?: string;
  extraCertUrl?: string;
  extraPhotoUrl?: string;
}

export interface ReporterVerificationChecks {
  portraitVerified?: boolean;
  identityVerified?: boolean;
  addressVerified?: boolean;
  educationVerified?: boolean;
  familyVerified?: boolean;
  termsAccepted?: boolean;
}

export interface ReporterProfile {
  id: string;
  userId?: string;
  pressId: string;
  name: string;
  handle?: string;
  email?: string;
  phone?: string;
  dateOfBirth?: string;
  fatherName?: string;
  motherName?: string;
  presentAddress?: string;
  permanentAddress?: string;
  identityDocType?: IdentityDocType;
  identityDocNumber?: string;
  identityExpiry?: string;
  highestDegree?: string;
  university?: string;
  passingYear?: string;
  majorSubject?: string;
  englishProficiency?: string;
  role: string;
  beat: string;
  location: string;
  bio: string;
  experience?: string;
  avatarUrl?: string;
  documents?: ReporterDocuments;
  verificationChecks?: ReporterVerificationChecks;
  termsAccepted?: boolean;
  reviewNote?: string;
  joinedAt: string;
  status: ReporterStatus;
  followers: number;
  isFollowed?: boolean;
  articlesCount?: number;
  verified: boolean;
}

export interface SignedInUser {
  id: string;
  name: string;
  email?: string;
  avatar?: string;
  role: string;
  isAdmin: boolean;
}

export interface MarginNote {
  label: string;
  text: string;
}

export interface Article {
  id: string;
  slug: string;
  section: NewsSection;
  kicker?: string;
  headline: string;
  deck: string;
  author: string;
  authorRole: string;
  authorUserId?: string;
  reporterId?: string;
  location: string;
  publishedAt: string;
  publishedAtIso?: string;
  readTimeMinutes: number;
  views: number;
  readCount?: number;
  status?: ArticleStatus;
  featured?: boolean;
  isLead?: boolean;
  isBreaking?: boolean;
  imageUrl?: string;
  imageAlt?: string;
  imageCaption?: string;
  imageCredit?: string;
  figureNumber?: string;
  pullQuote?: string;
  keyTakeaways?: string[];
  body: string[];
  marginNotes?: MarginNote[];
  tags: string[];
  cardTemplate?: CardTemplateId;
  cardHighlightText?: string;
  cardHighlight?: string;
  cardQuoteText?: string;
  cardQuote?: string;
  cardSpeakerName?: string;
  cardSpeaker?: string;
  cardUrl?: string;
  folderBucket?: string;
  fbPostId?: string;
  fbPostedAt?: string;
  fbError?: string;
}

export interface MarketMetric {
  symbol: string;
  name?: string;
  value: string;
  change: string;
  up?: boolean;
  isPositive?: boolean;
}

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  showInNav: boolean;
  sortOrder?: number;
}

export type NewsUploadFolder = 'avatars' | 'photos' | 'files' | 'media' | 'posts';

export interface MediaAsset {
  id: string;
  url: string;
  name: string;
  folder?: NewsUploadFolder;
  section?: string;
  articleId?: string;
  storageRelPath?: string;
  mimeType?: string;
  sizeBytes?: number;
  uploadedAt?: string;
  addedAt?: string;
  source: 'uploaded' | 'social_card' | 'editorial';
}

export interface UploadFolderStat {
  folder: NewsUploadFolder;
  fileCount: number;
  totalBytes: number;
}

export interface ReaderComment {
  id: string;
  articleId: string;
  articleHeadline: string;
  userId?: string;
  author: string;
  authorName?: string;
  text: string;
  createdAt: string;
  status: 'approved' | 'pending' | 'hidden';
}

export interface SubscriberRecord {
  id: string;
  email: string;
  editions: string[];
  subscribedAt: string;
}

export interface PollOption {
  id: string;
  label: string;
  votes: number;
}

export interface PollData {
  id?: string;
  active?: boolean;
  question: string;
  totalVotes?: number;
  options: PollOption[];
  votedOptionId?: string | null;
}

export interface SiteSettings {
  id?: string;
  siteDomain: string;
  siteName: string;
  activeTheme: string;
  tagline: string;
  editionLabel: string;
  contactEmail: string;
  copyrightText: string;
  breakingTickerEnabled: boolean;
  breakingBannerText: string;
  facebookPageUrl: string;
  twitterHandle: string;
  defaultCardTemplate?: CardTemplateId;
}

export interface FacebookPublicConfig {
  enabled: boolean;
  appId: string;
  pageId: string;
  pageLink: string;
  captionTemplate: string;
  defaultCardTemplate: CardTemplateId;
  hasAppSecret: boolean;
  appSecretPreview?: string;
  hasPageAccessToken: boolean;
  pageAccessTokenPreview?: string;
  hasAccessToken?: boolean;
  updatedAt?: string;
}

export interface AutoPostLogEntry {
  id: string;
  articleId: string;
  headline: string;
  template?: string;
  cardTemplate?: string;
  ok?: boolean;
  status?: 'published' | 'queued' | 'error';
  message: string;
  fbPostId?: string;
  createdAt: string;
}

export const BRAND_LOGO_PATH = '/news-assets/daily-bulletin-logo.png';

export const REPORTER_POSITIONS: { title: string; department: string; level: string }[] = [
  { title: 'Editor-in-Chief', department: 'Executive Editorial', level: 'Leadership' },
  { title: 'Executive Editor', department: 'Executive Editorial', level: 'Leadership' },
  { title: 'Managing Editor', department: 'Newsroom Operations', level: 'Leadership' },
  { title: 'Senior Desk Editor', department: 'Copy & Desk', level: 'Senior' },
  { title: 'Bureau Chief', department: 'Regional Bureaus', level: 'Senior' },
  { title: 'Chief Diplomatic Correspondent', department: 'World Affairs', level: 'Senior' },
  { title: 'Senior Political Correspondent', department: 'Politics', level: 'Senior' },
  { title: 'Investigative Journalist', department: 'Special Investigations', level: 'Senior' },
  { title: 'Financial & Markets Editor', department: 'Business', level: 'Senior' },
  { title: 'Business Correspondent', department: 'Business', level: 'Mid-Level' },
  { title: 'Technology & Science Editor', department: 'Technology', level: 'Senior' },
  { title: 'Foreign Correspondent', department: 'World Affairs', level: 'Mid-Level' },
  { title: 'Special Correspondent', department: 'Features', level: 'Senior' },
  { title: 'Staff Reporter', department: 'General News', level: 'Mid-Level' },
  { title: 'Field Correspondent', department: 'Field Reporting', level: 'Mid-Level' },
  { title: 'District / City Reporter', department: 'Local Desks', level: 'Associate' },
  { title: 'Senior Columnist & Opinion Writer', department: 'Opinion', level: 'Senior' },
  { title: 'Arts & Culture Critic', department: 'Culture', level: 'Mid-Level' },
  { title: 'Photojournalist & Visual Reporter', department: 'Visual Desk', level: 'Mid-Level' },
  { title: 'Junior / Associate Contributor', department: 'Contributor Network', level: 'Entry' },
];

export const CARD_TEMPLATES: {
  id: CardTemplateId;
  name: string;
  subtitle: string;
}[] = [
  { id: 'gradient-mint', name: 'Gradient Mint', subtitle: 'Full photo with dark scrim, white & mint headline' },
  { id: 'split-yellow', name: 'Split Dark Yellow', subtitle: 'Top photo, deep black panel, white & yellow headline' },
  { id: 'editorial-gold', name: 'Editorial Gold', subtitle: 'Full photo, left-aligned gold serif headline & source' },
  { id: 'quote-highlight', name: 'Quote Highlight', subtitle: 'Full photo, quote mark, crimson highlight strips & name' },
  { id: 'split-flame', name: 'Split Dark Report', subtitle: 'Top photo, kicker, orange-red accent & white headline' },
  { id: 'white-crimson', name: 'White Broadsheet', subtitle: 'Top photo, white canvas, crimson headline & byline' },
  { id: 'top-dark-split', name: 'Top Dark Split', subtitle: 'Dark top header & serif headline over bottom photo' },
  { id: 'bbc-crimson-block', name: 'BBC Crimson Block', subtitle: 'Bold broadcast red accent bar & crisp white news headline' },
  { id: 'minimal-editorial', name: 'Minimal Editorial', subtitle: 'Warm gallery frame, crisp serif headline & subtle rule' },
  { id: 'modern-glass-wire', name: 'Satin Magazine', subtitle: 'Full photo with smooth satin dark card & hairline border' },
  { id: 'qr-crimson-frame', name: 'QR Crimson Frame', subtitle: 'Crimson curve, black footer & auto-generated post QR code' },
];

export const DEFAULT_CARD_TEMPLATE: CardTemplateId = 'gradient-mint';

export function normalizeCardTemplate(value?: string | null): CardTemplateId {
  if (value && CARD_TEMPLATES.some((t) => t.id === value)) {
    return value as CardTemplateId;
  }
  return DEFAULT_CARD_TEMPLATE;
}
