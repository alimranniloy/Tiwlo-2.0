import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Briefcase,
  Check,
  Copy,
  Download,
  Eye,
  FileCheck,
  GraduationCap,
  IdCard,
  MapPin,
  ShieldAlert,
  Trash2,
  UserCheck,
  Users,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  BRAND_LOGO_PATH,
  REPORTER_POSITIONS,
  type ReporterProfile,
  type ReporterVerificationChecks,
} from '../../types/news';
import { deleteReporterAdminApi, updateReporterAdminApi } from '../../api/newsApi';
import { renderPressIdCardDataUrl } from '../../utils/pressCardRenderer';

interface ReportersAdminPageProps {
  reporters: ReporterProfile[];
  onReportersChange: (reporters: ReporterProfile[]) => void;
}

export function ReportersAdminPage({
  reporters,
  onReportersChange,
  onRefresh,
  refreshing = false,
}: ReportersAdminPageProps & { onRefresh?: () => void; refreshing?: boolean }) {
  const initialPending = reporters.filter((r) => r.status === 'pending').length;
  const userToggledFilterRef = useRef(false);
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved'>(
    initialPending > 0 ? 'pending' : 'all',
  );
  const selectFilter = (next: 'all' | 'pending' | 'approved') => {
    userToggledFilterRef.current = true;
    setFilter(next);
  };
  useEffect(() => {
    if (!userToggledFilterRef.current && initialPending > 0 && filter === 'all') {
      setFilter('pending');
    }
  }, [initialPending, filter]);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<{ label: string; url: string } | null>(null);
  const [previewCard, setPreviewCard] = useState<ReporterProfile | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const inspecting = reporters.find((r) => r.id === inspectingId) || null;

  // Local editable fields inside the dedicated verification/edit page
  const [editRole, setEditRole] = useState('');
  const [editBeat, setEditBeat] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editChecks, setEditChecks] = useState<ReporterVerificationChecks>({});

  const openInspector = (rep: ReporterProfile) => {
    setInspectingId(rep.id);
    setEditRole(rep.role);
    setEditBeat(rep.beat);
    setEditLocation(rep.location);
    setEditChecks({ ...(rep.verificationChecks || {}) });
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const pendingCount = reporters.filter((r) => r.status === 'pending').length;
  const approvedCount = reporters.filter((r) => r.status === 'approved').length;

  const visibleReporters = reporters.filter((r) => {
    if (filter === 'pending') return r.status === 'pending';
    if (filter === 'approved') return r.status === 'approved';
    return true;
  });

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const generateNextPressId = (): string => {
    const existingNums = reporters
      .map((r) => {
        const m = /DB-\d{4}-(\d+)/.exec(r.pressId);
        return m ? Number(m[1]) : 0;
      })
      .filter((n) => !Number.isNaN(n));
    const maxNum = existingNums.length > 0 ? Math.max(...existingNums) : 100;
    return `DB-2026-${String(maxNum + 1).padStart(4, '0')}`;
  };

  const handleSavePositionEdits = async (rep: ReporterProfile) => {
    try {
      const { reporter } = await updateReporterAdminApi(rep.id, {
        role: editRole || rep.role,
        beat: editBeat || rep.beat,
        location: editLocation || rep.location,
      });
      onReportersChange(reporters.map((r) => (r.id === rep.id ? { ...r, ...reporter } : r)));
      showNotice(`Saved updated position (${reporter.role}) for ${rep.name}.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update reporter.');
    }
  };

  const handleApprove = async (rep: ReporterProfile) => {
    const updatedRole = inspecting?.id === rep.id && editRole ? editRole : rep.role;
    const updatedBeat = inspecting?.id === rep.id && editBeat ? editBeat : rep.beat;
    const updatedLocation = inspecting?.id === rep.id && editLocation ? editLocation : rep.location;
    try {
      const { reporter } = await updateReporterAdminApi(rep.id, {
        status: 'approved',
        verified: true,
        role: updatedRole,
        beat: updatedBeat,
        location: updatedLocation,
      });
      onReportersChange(reporters.map((r) => (r.id === rep.id ? { ...r, ...reporter } : r)));
      showNotice(`${rep.name} approved as ${reporter.role}! Official Press ID: ${reporter.pressId}`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not approve reporter.');
    }
  };

  const handleReject = async (rep: ReporterProfile) => {
    await handleSuspend(rep);
  };

  const handleSuspend = async (rep: ReporterProfile) => {
    try {
      const { reporter } = await updateReporterAdminApi(rep.id, {
        status: 'suspended',
        verified: false,
      });
      onReportersChange(reporters.map((r) => (r.id === rep.id ? { ...r, ...reporter } : r)));
      showNotice(`${rep.name} credential suspended.`);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not suspend reporter.');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteReporterAdminApi(id);
      onReportersChange(reporters.filter((r) => r.id !== id));
      if (inspectingId === id) setInspectingId(null);
      showNotice('Reporter record removed.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not delete reporter.');
    }
  };

  const handleCopyId = async (pressId: string) => {
    try {
      await navigator.clipboard.writeText(pressId);
    } catch {
      // Ignore
    }
    setCopiedId(pressId);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleDownloadCard = async (rep: ReporterProfile) => {
    const url = await renderPressIdCardDataUrl(rep);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${rep.pressId}-press-id.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  // Dedicated full-page document verification & position editor view
  if (inspecting) {
    const docItems: { key: string; label: string; url?: string }[] = [
      { key: 'portrait', label: 'Official Portrait Photo', url: inspecting.avatarUrl },
      { key: 'idFront', label: `${inspecting.identityDocType || 'ID'} Front Side`, url: inspecting.documents?.idFrontUrl },
      { key: 'idBack', label: `${inspecting.identityDocType || 'ID'} Back Side`, url: inspecting.documents?.idBackUrl },
      { key: 'selfie', label: 'Selfie Holding ID', url: inspecting.documents?.selfieWithIdUrl },
      { key: 'address', label: 'Address Proof Document', url: inspecting.documents?.addressDocUrl },
      { key: 'education', label: 'Honours / Degree Certificate', url: inspecting.documents?.educationCertUrl },
      { key: 'cv', label: 'CV / Resume Scan', url: inspecting.documents?.cvDocUrl },
      { key: 'extraCert', label: 'English / Extra Certificate', url: inspecting.documents?.extraCertUrl },
      { key: 'extraPhoto', label: 'Supporting Photo', url: inspecting.documents?.extraPhotoUrl },
    ];

    const initials = inspecting.name
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() || '')
      .join('');

    return (
      <div className="space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-bulletin pb-4">
          <div>
            <button
              type="button"
              onClick={() => setInspectingId(null)}
              className="mb-2 inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-bulletin"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to All Reporters</span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-3xl font-bold text-ink">{inspecting.name}</h1>
              {inspecting.verified && <BadgeCheck className="h-6 w-6 text-bulletin" />}
            </div>
            <p className="text-xs text-ink-muted">
              Press ID: <strong className="font-mono text-bulletin">{inspecting.pressId}</strong> ·
              Status: <strong className="uppercase">{inspecting.status}</strong> · Applied:{' '}
              {inspecting.joinedAt}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {inspecting.status === 'approved' && (
              <button
                type="button"
                onClick={() => setPreviewCard({ ...inspecting, role: editRole, beat: editBeat, location: editLocation })}
                className="inline-flex cursor-pointer items-center gap-1.5 border border-rule bg-white px-4 py-2 text-xs font-semibold text-ink hover:border-bulletin hover:text-bulletin"
              >
                <IdCard className="h-4 w-4 text-bulletin" />
                <span>View Press ID</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => handleSavePositionEdits(inspecting)}
              className="cursor-pointer border border-ink bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-ink hover:text-white"
            >
              Save Changes
            </button>
            {inspecting.status !== 'approved' && (
              <button
                type="button"
                onClick={() => handleApprove(inspecting)}
                className="inline-flex cursor-pointer items-center gap-1.5 bg-bulletin px-5 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
              >
                <UserCheck className="h-4 w-4" />
                <span>Approve & Issue ID Card</span>
              </button>
            )}
          </div>
        </div>

        {toast && (
          <div className="border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
            {toast}
          </div>
        )}

        {/* Position Assignment & Verification Checklist */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="border border-rule bg-white p-6 lg:col-span-7">
            <h2 className="mb-4 flex items-center gap-2 border-b border-rule pb-2 font-display text-lg font-bold text-ink">
              <Briefcase className="h-4 w-4 text-bulletin" />
              <span>Assign / Edit Official Position (20 Roles)</span>
            </h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Official Position Title
                </label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="w-full border border-rule bg-white px-3.5 py-2.5 text-sm font-semibold text-ink focus:border-bulletin focus:outline-none"
                >
                  {REPORTER_POSITIONS.map((p, idx) => (
                    <option key={p.title} value={p.title}>
                      {idx + 1}. {p.title} — {p.department} ({p.level})
                    </option>
                  ))}
                </select>
                {inspecting.requestedRole && inspecting.requestedRole !== editRole && (
                  <p className="mt-1 text-[11px] text-ink-muted">
                    Originally requested: <strong>{inspecting.requestedRole}</strong>
                  </p>
                )}
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Beat / Desk</label>
                <input
                  type="text"
                  value={editBeat}
                  onChange={(e) => setEditBeat(e.target.value)}
                  className="w-full border border-rule px-3.5 py-2 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Bureau / Location
                </label>
                <input
                  type="text"
                  value={editLocation}
                  onChange={(e) => setEditLocation(e.target.value)}
                  className="w-full border border-rule px-3.5 py-2 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div className="border border-rule bg-white p-6 lg:col-span-5">
            <h2 className="mb-4 flex items-center gap-2 border-b border-rule pb-2 font-display text-lg font-bold text-ink">
              <FileCheck className="h-4 w-4 text-bulletin" />
              <span>KYC Verification Checklist</span>
            </h2>
            <div className="space-y-2.5 text-xs font-medium">
              {(
                [
                  { key: 'portraitVerified', label: 'Portrait Photo Matches Applicant' },
                  { key: 'identityVerified', label: 'NID / Passport / License Verified' },
                  { key: 'addressVerified', label: 'Address Proof Document Verified' },
                  { key: 'educationVerified', label: 'Honours / Degree Certificate Verified' },
                  { key: 'familyVerified', label: 'Family / Emergency Details Checked' },
                ] as const
              ).map((item) => (
                <label key={item.key} className="flex cursor-pointer items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editChecks[item.key])}
                    onChange={(e) =>
                      setEditChecks((prev) => ({ ...prev, [item.key]: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#790026]"
                  />
                  <span>{item.label}</span>
                </label>
              ))}
              <div className="border-t border-rule pt-2 text-[11px] text-emerald-800">
                {inspecting.termsAcceptedAt
                  ? `Non-Salaried Terms Accepted on ${inspecting.termsAcceptedAt}`
                  : 'Legacy staff account'}
              </div>
            </div>
          </div>
        </div>

        {/* Full Personal, Family, Address & Education Dossier */}
        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          <div className="border border-rule bg-white p-5 text-xs">
            <h3 className="mb-3 flex items-center gap-1.5 border-b border-rule pb-2 font-bold text-bulletin">
              <Users className="h-4 w-4" /> Family & Personal
            </h3>
            <dl className="space-y-2">
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Father&apos;s Name</dt>
                <dd className="font-semibold text-ink">{inspecting.fatherName || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Mother&apos;s Name</dt>
                <dd className="font-semibold text-ink">{inspecting.motherName || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Emergency Contact</dt>
                <dd className="text-right text-ink">
                  {inspecting.emergencyContactName || '—'}
                  {inspecting.emergencyContactRelation ? ` (${inspecting.emergencyContactRelation})` : ''}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">DOB / Blood</dt>
                <dd className="text-ink">
                  {inspecting.dateOfBirth || '—'} / {inspecting.bloodGroup || '—'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Nationality</dt>
                <dd className="text-ink">{inspecting.nationality || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Phone</dt>
                <dd className="text-ink">{inspecting.phone || '—'}</dd>
              </div>
            </dl>
          </div>

          <div className="border border-rule bg-white p-5 text-xs">
            <h3 className="mb-3 flex items-center gap-1.5 border-b border-rule pb-2 font-bold text-bulletin">
              <MapPin className="h-4 w-4" /> Address & Identity
            </h3>
            <dl className="space-y-2">
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">ID Type</dt>
                <dd className="font-semibold text-ink">{inspecting.identityDocType || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">ID Number</dt>
                <dd className="font-mono font-semibold text-bulletin">
                  {inspecting.identityDocNumber || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Present Address</dt>
                <dd className="mt-0.5 text-ink">{inspecting.presentAddress || '—'}</dd>
              </div>
              <div>
                <dt className="text-ink-muted">Permanent Address</dt>
                <dd className="mt-0.5 text-ink">{inspecting.permanentAddress || '—'}</dd>
              </div>
            </dl>
          </div>

          <div className="border border-rule bg-white p-5 text-xs">
            <h3 className="mb-3 flex items-center gap-1.5 border-b border-rule pb-2 font-bold text-bulletin">
              <GraduationCap className="h-4 w-4" /> Education & English
            </h3>
            <dl className="space-y-2">
              <div>
                <dt className="text-ink-muted">Degree</dt>
                <dd className="font-semibold text-ink">{inspecting.highestDegree || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">University</dt>
                <dd className="text-right text-ink">{inspecting.university || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">Passing Year</dt>
                <dd className="text-ink tabular-nums">{inspecting.passingYear || '—'}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-ink-muted">English Level</dt>
                <dd className="font-semibold text-emerald-800">
                  {inspecting.englishProficiency || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-ink-muted">Experience</dt>
                <dd className="mt-0.5 text-ink-secondary">{inspecting.experience || '—'}</dd>
              </div>
            </dl>
          </div>
        </div>

        {/* All Uploaded KYC Documents Grid */}
        <section className="border border-rule bg-white p-6">
          <h2 className="mb-4 border-b border-rule-strong pb-2 font-display text-xl font-bold text-ink">
            Submitted Verification Documents
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {docItems.map((doc) => (
              <div key={doc.key} className="border border-rule bg-paper-soft p-3">
                <div className="mb-2 flex items-center justify-between text-xs font-bold text-ink">
                  <span>{doc.label}</span>
                  {doc.url ? (
                    <span className="text-[10px] text-emerald-800">Uploaded</span>
                  ) : (
                    <span className="text-[10px] text-ink-muted">Not Provided</span>
                  )}
                </div>
                {doc.url ? (
                  <button
                    type="button"
                    onClick={() => setZoomImage({ label: doc.label, url: doc.url! })}
                    className="group relative aspect-[16/10] w-full cursor-pointer overflow-hidden border border-rule bg-white"
                  >
                    <img
                      src={doc.url}
                      alt={doc.label}
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 transition-opacity group-hover:opacity-100">
                      <ZoomIn className="h-6 w-6 text-white" />
                    </span>
                  </button>
                ) : (
                  <div className="flex aspect-[16/10] w-full items-center justify-center border border-dashed border-rule bg-white text-xs text-ink-muted">
                    No file uploaded
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Bottom Moderation Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-5">
          <div className="flex flex-wrap gap-2">
            {inspecting.status === 'pending' && (
              <button
                type="button"
                onClick={() => handleReject(inspecting)}
                className="cursor-pointer border border-rule bg-white px-4 py-2 text-xs font-semibold text-ink-secondary hover:border-bulletin hover:text-bulletin"
              >
                Reject Application
              </button>
            )}
            {inspecting.status === 'approved' && (
              <button
                type="button"
                onClick={() => handleSuspend(inspecting)}
                className="inline-flex cursor-pointer items-center gap-1 border border-rule bg-white px-4 py-2 text-xs font-semibold text-bulletin hover:bg-bulletin-tint"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>Suspend Credential</span>
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => handleDelete(inspecting.id)}
            className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-ink-muted hover:text-bulletin"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>Delete Record</span>
          </button>
        </div>

        {/* Fullscreen Document Zoom Lightbox */}
        {zoomImage && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
            onClick={() => setZoomImage(null)}
          >
            <div className="relative max-h-[90vh] max-w-4xl" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setZoomImage(null)}
                className="absolute -top-10 right-0 inline-flex cursor-pointer items-center gap-1 text-sm font-semibold text-white"
              >
                <X className="h-5 w-5" /> Close
              </button>
              <div className="mb-2 text-xs font-bold tracking-wider text-white/90">
                {zoomImage.label}
              </div>
              <img
                src={zoomImage.url}
                alt={zoomImage.label}
                className="max-h-[82vh] w-auto border-2 border-white object-contain"
              />
            </div>
          </div>
        )}

        {/* Press ID Card Preview Modal */}
        {previewCard && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
            onClick={() => setPreviewCard(null)}
          >
            <div
              className="relative w-full max-w-[600px] border-[3px] border-bulletin bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => setPreviewCard(null)}
                className="absolute right-3 top-3 cursor-pointer text-white"
              >
                <X className="h-5 w-5" />
              </button>
              <div className="bg-bulletin px-6 py-4 text-white">
                <img
                  src={BRAND_LOGO_PATH}
                  alt="Daily Bulletin"
                  className="h-7 w-auto brightness-0 invert"
                />
                <div className="mt-1 font-mono text-xs text-[#f7d5df]">
                  OFFICIAL PRESS CREDENTIAL · {previewCard.pressId}
                </div>
              </div>
              <div className="flex flex-col gap-5 p-6 sm:flex-row">
                <div className="h-40 w-32 shrink-0 overflow-hidden border border-bulletin-rule bg-paper-soft">
                  {previewCard.avatarUrl ? (
                    <img
                      src={previewCard.avatarUrl}
                      alt={previewCard.name}
                      className="h-full w-full object-cover object-top"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center font-display text-3xl font-bold text-bulletin">
                      {initials}
                    </div>
                  )}
                </div>
                <div className="space-y-1.5 text-sm">
                  <div className="inline-flex items-center gap-1 text-xs font-bold text-bulletin">
                    <BadgeCheck className="h-4 w-4" /> VERIFIED JOURNALIST
                  </div>
                  <h3 className="font-display text-2xl font-bold text-ink">{previewCard.name}</h3>
                  <p className="text-xs font-semibold text-ink-secondary">
                    {previewCard.role} · {previewCard.beat}
                  </p>
                  <p className="pt-2 text-xs text-ink-muted">
                    Bureau: <strong className="text-ink">{previewCard.location}</strong>
                  </p>
                  <button
                    type="button"
                    onClick={() => handleDownloadCard(previewCard)}
                    className="mt-3 inline-flex cursor-pointer items-center gap-1.5 bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Download Press ID PNG</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Main Reporters Directory List View
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-bulletin pb-4">
        <div>
          <div className="text-xs font-semibold tracking-wider text-bulletin">
            PRESS ACCREDITATION
          </div>
          <h1 className="mt-1 font-display text-3xl font-bold text-ink">
            Reporters, KYC & Press ID Cards
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Click &ldquo;View &amp; Verify&rdquo; on any pending or active reporter to
            inspect all uploaded documents, change their position from 20 official roles,
            and issue Press ID cards.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onRefresh && (
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="cursor-pointer border border-rule bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:border-bulletin hover:text-bulletin disabled:opacity-60"
            >
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          )}
          <div className="flex items-center gap-1 border border-rule bg-white p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => selectFilter('all')}
            className={`cursor-pointer px-3 py-1.5 ${
              filter === 'all' ? 'bg-bulletin text-white' : 'text-ink-muted hover:text-ink'
            }`}
          >
            All ({reporters.length})
          </button>
          <button
            type="button"
            onClick={() => selectFilter('pending')}
            className={`cursor-pointer px-3 py-1.5 ${
              filter === 'pending' ? 'bg-bulletin text-white' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Pending ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => selectFilter('approved')}
            className={`cursor-pointer px-3 py-1.5 ${
              filter === 'approved' ? 'bg-bulletin text-white' : 'text-ink-muted hover:text-ink'
            }`}
          >
            Verified ({approvedCount})
          </button>
        </div>
        </div>
      </div>

      {toast && (
        <div className="border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
          {toast}
        </div>
      )}

      {visibleReporters.length === 0 ? (
        <div className="border border-rule bg-white py-12 text-center font-serif text-sm text-ink-muted">
          No reporter records match this filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {visibleReporters.map((rep) => {
            const initials = rep.name
              .split(/\s+/)
              .slice(0, 2)
              .map((s) => s[0]?.toUpperCase() || '')
              .join('');
            return (
              <div
                key={rep.id}
                className="flex flex-col justify-between border border-rule bg-white p-5"
              >
                <div className="flex items-start gap-4">
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border-2 border-bulletin-rule bg-bulletin-tint">
                    {rep.avatarUrl ? (
                      <img
                        src={rep.avatarUrl}
                        alt={rep.name}
                        className="h-full w-full object-cover object-top"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-display text-xl font-bold text-bulletin">
                        {initials}
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h2 className="font-display text-xl font-bold text-ink">{rep.name}</h2>
                      {rep.verified && <BadgeCheck className="h-4 w-4 text-bulletin" />}
                    </div>
                    <div className="text-xs font-semibold text-bulletin">{rep.role}</div>
                    <div className="text-xs text-ink-muted">
                      @{rep.handle} · {rep.beat} · {rep.location}
                    </div>
                    {rep.highestDegree && (
                      <div className="mt-1 text-[11px] text-ink-secondary">
                        {rep.highestDegree}
                      </div>
                    )}
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-rule pt-3 text-xs">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleCopyId(rep.pressId)}
                      className="inline-flex cursor-pointer items-center gap-1 border border-rule bg-paper-soft px-2 py-1 font-mono text-[11px] font-semibold text-ink hover:border-bulletin"
                      title="Copy Press ID"
                    >
                      <span>{rep.pressId}</span>
                      {copiedId === rep.pressId ? (
                        <Check className="h-3 w-3 text-emerald-700" />
                      ) : (
                        <Copy className="h-3 w-3 text-ink-muted" />
                      )}
                    </button>
                    <span
                      className={`font-bold ${
                        rep.status === 'approved'
                          ? 'text-emerald-800'
                          : rep.status === 'pending'
                            ? 'text-bulletin'
                            : 'text-ink-muted'
                      }`}
                    >
                      {rep.status.toUpperCase()}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openInspector(rep)}
                      className="inline-flex cursor-pointer items-center gap-1.5 bg-bulletin px-3 py-1.5 font-semibold text-white hover:bg-bulletin-dark"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>{rep.status === 'pending' ? 'View & Verify' : 'Edit / Inspect'}</span>
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
