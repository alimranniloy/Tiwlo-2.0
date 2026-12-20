import { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Check,
  CheckCircle2,
  FileCheck,
  GraduationCap,
  IdCard,
  MapPin,
  ScrollText,
  ShieldCheck,
  Trash2,
  Upload,
  User,
  Users,
} from 'lucide-react';
import {
  REPORTER_POSITIONS,
  type CategoryItem,
  type IdentityDocType,
  type ReporterDocuments,
  type ReporterProfile,
} from '../types/news';
import { uploadImageFile } from '../utils/imageUpload';
import { submitReporterApplicationApi } from '../api/newsApi';

interface ReporterRegisterPageProps {
  categories: CategoryItem[];
  onSubmitApplication: (reporter: ReporterProfile) => void;
  onBack: () => void;
}

const STEPS = [
  { id: 1, title: 'Personal & Photo', icon: User },
  { id: 2, title: 'Family & Address', icon: Users },
  { id: 3, title: 'ID Verification', icon: IdCard },
  { id: 4, title: 'Education & Role', icon: GraduationCap },
  { id: 5, title: 'Terms & Conditions', icon: ScrollText },
  { id: 6, title: 'Review & Submit', icon: FileCheck },
];

interface DocUploadBoxProps {
  label: string;
  hint: string;
  value?: string;
  required?: boolean;
  onSelect: (file: File) => void;
  onClear: () => void;
  loading?: boolean;
}

function DocUploadBox({
  label,
  hint,
  value,
  required,
  onSelect,
  onClear,
  loading,
}: DocUploadBoxProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <div className="border border-rule bg-paper-soft p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-ink">
          {label} {required && <span className="text-bulletin">*</span>}
        </span>
        {value && (
          <button
            type="button"
            onClick={onClear}
            className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-bulletin hover:underline"
          >
            <Trash2 className="h-3 w-3" />
            Remove
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onSelect(f);
          if (inputRef.current) inputRef.current.value = '';
        }}
      />

      {value ? (
        <div className="relative aspect-[16/10] w-full overflow-hidden border border-rule bg-white">
          <img src={value} alt={label} className="h-full w-full object-cover" />
          <div className="absolute bottom-2 right-2 inline-flex items-center gap-1 bg-emerald-800/90 px-2 py-0.5 text-[10px] font-bold text-white">
            <Check className="h-3 w-3" />
            Uploaded
          </div>
        </div>
      ) : (
        <button
          type="button"
          disabled={loading}
          onClick={() => inputRef.current?.click()}
          className="flex aspect-[16/10] w-full cursor-pointer flex-col items-center justify-center border-2 border-dashed border-rule bg-white px-3 text-center transition-colors hover:border-bulletin hover:bg-bulletin-tint/40"
        >
          <Upload className="mb-2 h-5 w-5 text-bulletin" />
          <span className="text-xs font-semibold text-ink">
            {loading ? 'Uploading…' : 'Upload File from Device'}
          </span>
          <span className="mt-1 text-[10px] text-ink-muted">{hint}</span>
        </button>
      )}
    </div>
  );
}

export function ReporterRegisterPage({
  categories,
  onSubmitApplication,
  onBack,
}: ReporterRegisterPageProps) {
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState<ReporterProfile | null>(null);

  // Step 1: Personal
  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [gender, setGender] = useState('Male');
  const [nationality, setNationality] = useState('');
  const [bloodGroup, setBloodGroup] = useState('O+');
  const [avatarUrl, setAvatarUrl] = useState('');

  // Step 2: Family & Address
  const [fatherName, setFatherName] = useState('');
  const [motherName, setMotherName] = useState('');
  const [emergencyContactName, setEmergencyContactName] = useState('');
  const [emergencyContactRelation, setEmergencyContactRelation] = useState('Father');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState('');
  const [presentAddress, setPresentAddress] = useState('');
  const [permanentAddress, setPermanentAddress] = useState('');
  const [location, setLocation] = useState('');
  const [postalCode, setPostalCode] = useState('');

  // Step 3: Identity Verification
  const [identityDocType, setIdentityDocType] = useState<IdentityDocType>('NID Card');
  const [identityDocNumber, setIdentityDocNumber] = useState('');
  const [identityExpiry, setIdentityExpiry] = useState('');

  // Step 4: Education & Position
  const [selectedPosition, setSelectedPosition] = useState(REPORTER_POSITIONS[13].title); // Staff Reporter
  const [beat, setBeat] = useState(categories[0]?.name || 'World');
  const [highestDegree, setHighestDegree] = useState('Bachelor of Arts (Honours)');
  const [university, setUniversity] = useState('');
  const [passingYear, setPassingYear] = useState('');
  const [majorSubject, setMajorSubject] = useState('');
  const [englishProficiency, setEnglishProficiency] = useState('Fluent / Professional');
  const [experience, setExperience] = useState('');
  const [bio, setBio] = useState('');

  // Step 5: Terms & Account Password
  const [password, setPassword] = useState('');
  const [agreeNonSalaried, setAgreeNonSalaried] = useState(false);
  const [agreeStandards, setAgreeStandards] = useState(false);
  const [agreeEducation, setAgreeEducation] = useState(false);
  const [agreeAuthenticity, setAgreeAuthenticity] = useState(false);

  // Uploaded documents map
  const [documents, setDocuments] = useState<ReporterDocuments>({});

  const uploadApplicantAsset = async (
    file: File,
    key: string,
    onDone: (url: string) => void,
  ) => {
    setUploadingKey(key);
    setError('');
    try {
      const folder = key === 'avatar' ? 'avatars' : 'files';
      const asset = await uploadImageFile(file, {
        folder,
        ownerScope: email.trim().toLowerCase() || name.trim() || 'applicant',
        allowPdf: folder === 'files',
      });
      onDone(asset.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'File upload failed.');
    } finally {
      setUploadingKey(null);
    }
  };

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (!name.trim()) return 'Full legal name is required.';
      if (!email.trim() || !email.includes('@')) return 'A valid email address is required.';
      if (!phone.trim()) return 'Phone number is required.';
      if (!dateOfBirth) return 'Date of birth is required.';
      if (!avatarUrl) return 'Please upload your official Press ID portrait photo.';
    } else if (s === 2) {
      if (!fatherName.trim()) return "Father's full name is required.";
      if (!motherName.trim()) return "Mother's full name is required.";
      if (!presentAddress.trim()) return 'Present residential address is required.';
      if (!permanentAddress.trim()) return 'Permanent address is required.';
      if (!location.trim()) return 'City / bureau location is required.';
      if (!documents.addressDocUrl) {
        return 'Please upload an address verification document (utility bill, bank statement, or residence proof).';
      }
    } else if (s === 3) {
      if (!identityDocNumber.trim()) return `Please enter your ${identityDocType} number.`;
      if (!documents.idFrontUrl) return `Please upload the front side of your ${identityDocType}.`;
      if (identityDocType !== 'Passport' && !documents.idBackUrl) {
        return `Please upload the back side of your ${identityDocType}.`;
      }
      if (!documents.selfieWithIdUrl) {
        return 'Please upload a clear selfie holding your identity document.';
      }
    } else if (s === 4) {
      if (!university.trim()) return 'University / institution name is required.';
      if (!passingYear.trim()) return 'Graduation passing year is required.';
      if (!bio.trim()) return 'Please write a short professional biography.';
      if (!documents.educationCertUrl) {
        return 'Please upload your Honours / Bachelor’s degree certificate.';
      }
    } else if (s === 5) {
      if (!agreeNonSalaried || !agreeStandards || !agreeEducation || !agreeAuthenticity) {
        return 'You must review and accept all Contributor Terms & Conditions checkboxes to continue.';
      }
      if (password.trim().length > 0 && password.trim().length < 4) {
        return 'Password must be at least 4 characters.';
      }
    }
    return null;
  };

  const handleNext = () => {
    const err = validateStep(step);
    if (err) {
      setError(err);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setError('');
    setStep((prev) => Math.min(6, prev + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePrev = () => {
    setError('');
    setStep((prev) => Math.max(1, prev - 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleFinalSubmit = async () => {
    setError('');
    const cleanHandle = (handle.trim() || name.toLowerCase().replace(/[^a-z0-9]/g, ''))
      .replace(/^@+/, '')
      .slice(0, 28);

    try {
      const result = await submitReporterApplicationApi({
        name: name.trim(),
        handle: cleanHandle || `reporter${Date.now().toString().slice(-4)}`,
        email: email.trim(),
        phone: phone.trim(),
        dateOfBirth,
        fatherName: fatherName.trim(),
        motherName: motherName.trim(),
        presentAddress: presentAddress.trim(),
        permanentAddress: permanentAddress.trim(),
        location: location.trim(),
        identityDocType,
        identityDocNumber: identityDocNumber.trim(),
        identityExpiry: identityExpiry || '',
        highestDegree,
        university: university.trim(),
        passingYear: passingYear.trim(),
        majorSubject: majorSubject.trim(),
        englishProficiency,
        role: selectedPosition,
        beat,
        bio: bio.trim(),
        experience: experience.trim() || '',
        avatarUrl,
        documents,
        termsAccepted: true,
      });
      onSubmitApplication(result.reporter);
      setSubmitted(result.reporter);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit application.');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  if (submitted) {
    return (
      <div className="mx-auto max-w-[720px] px-4 py-12 sm:px-6">
        <div className="double-rule-top border border-rule bg-white p-8 text-center sm:p-12">
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-700" />
          <h1 className="mt-4 font-display text-3xl font-bold text-ink">
            Application Submitted for Verification
          </h1>
          <p className="mx-auto mt-3 max-w-lg font-serif text-base leading-relaxed text-ink-secondary">
            Thank you, <strong>{submitted.name}</strong>. Your full KYC dossier, identity
            documents, academic certificate, and request for{' '}
            <strong className="text-bulletin">{submitted.requestedRole}</strong> are now
            awaiting editorial verification. Once reviewed and approved, your official Press
            ID Card will be issued.
          </p>
          <div className="mx-auto mt-6 inline-block border border-rule bg-paper-soft px-6 py-3.5 text-xs text-ink-muted">
            Tracking Reference:{' '}
            <strong className="font-mono text-base text-bulletin">{submitted.pressId}</strong>
          </div>
          <div className="mt-8">
            <button
              type="button"
              onClick={onBack}
              className="cursor-pointer bg-bulletin px-7 py-3 text-sm font-semibold text-white hover:bg-bulletin-dark"
            >
              Return to Daily Bulletin
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[980px] px-4 py-8 sm:px-6 lg:py-12">
      <button
        type="button"
        onClick={onBack}
        className="mb-5 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary hover:text-bulletin"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Return to Daily Bulletin</span>
      </button>

      {/* Header */}
      <div className="mb-6 border-b-2 border-bulletin pb-4">
        <div className="inline-flex items-center gap-1.5 text-xs font-bold tracking-wider text-bulletin">
          <BadgeCheck className="h-4 w-4" />
          <span>PRESS ACCREDITATION & KYC APPLICATION</span>
        </div>
        <h1 className="mt-1 font-display text-3xl font-bold text-ink sm:text-4xl">
          Register as a Reporter
        </h1>
        <p className="mt-1.5 font-serif text-sm text-ink-secondary sm:text-base">
          Complete all 6 dedicated verification steps below to apply for a verified Daily
          Bulletin Press ID Card.
        </p>
      </div>

      {/* Dedicated 6-Step Progress Bar */}
      <nav
        aria-label="Registration steps"
        className="mb-8 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
      >
        {STEPS.map((s) => {
          const Icon = s.icon;
          const isCurrent = step === s.id;
          const isDone = step > s.id;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                if (s.id < step) {
                  setError('');
                  setStep(s.id);
                }
              }}
              className={`flex items-center gap-2 border px-3 py-2.5 text-left text-xs transition-colors ${
                isCurrent
                  ? 'border-bulletin bg-bulletin text-white'
                  : isDone
                    ? 'cursor-pointer border-emerald-200 bg-emerald-50 text-emerald-900'
                    : 'border-rule bg-white text-ink-muted'
              }`}
            >
              <span className="shrink-0 font-bold tabular-nums">
                {isDone ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
              </span>
              <span className="truncate font-semibold">
                {s.id}. {s.title}
              </span>
            </button>
          );
        })}
      </nav>

      {error && (
        <div
          className="mb-6 border border-bulletin-rule bg-bulletin-tint px-4 py-3 text-sm font-medium text-bulletin"
          role="alert"
        >
          {error}
        </div>
      )}

      {/* Step Content Card */}
      <div className="double-rule-top border border-rule bg-white p-6 sm:p-9">
        {/* STEP 1: PERSONAL & PORTRAIT */}
        {step === 1 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-ink">
                Step 1: Personal Details & Official Portrait
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Enter your legal name exactly as it appears on your government ID document.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
              <div className="md:col-span-4">
                <DocUploadBox
                  label="Official Press ID Photo"
                  hint="Clear front-facing portrait (PNG/JPG)"
                  value={avatarUrl}
                  required
                  loading={uploadingKey === 'avatar'}
                  onSelect={(f) => uploadApplicantAsset(f, 'avatar', setAvatarUrl)}
                  onClear={() => setAvatarUrl('')}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:col-span-8">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Full Legal Name *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="As on NID / Passport"
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Preferred @Handle
                  </label>
                  <input
                    type="text"
                    value={handle}
                    onChange={(e) => setHandle(e.target.value)}
                    placeholder="e.g. nadiarahman"
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="reporter@example.com"
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Phone Number *
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+880 / +44 …"
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Date of Birth *
                  </label>
                  <input
                    type="date"
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Gender</label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    className="w-full border border-rule bg-white px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  >
                    <option>Male</option>
                    <option>Female</option>
                    <option>Other / Prefer not to say</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Nationality
                  </label>
                  <input
                    type="text"
                    value={nationality}
                    onChange={(e) => setNationality(e.target.value)}
                    placeholder="e.g. Bangladeshi, British"
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Blood Group (for Press ID)
                  </label>
                  <select
                    value={bloodGroup}
                    onChange={(e) => setBloodGroup(e.target.value)}
                    className="w-full border border-rule bg-white px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  >
                    {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                      <option key={bg}>{bg}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: FAMILY & ADDRESS */}
        {step === 2 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-ink">
                Step 2: Family Details & Address Verification
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Provide parent/guardian details and upload proof of your residential address.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Father&apos;s Full Name *
                </label>
                <input
                  type="text"
                  value={fatherName}
                  onChange={(e) => setFatherName(e.target.value)}
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Mother&apos;s Full Name *
                </label>
                <input
                  type="text"
                  value={motherName}
                  onChange={(e) => setMotherName(e.target.value)}
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Emergency Family Member Name
                </label>
                <input
                  type="text"
                  value={emergencyContactName}
                  onChange={(e) => setEmergencyContactName(e.target.value)}
                  placeholder="Spouse / Parent / Sibling"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Relationship
                  </label>
                  <select
                    value={emergencyContactRelation}
                    onChange={(e) => setEmergencyContactRelation(e.target.value)}
                    className="w-full border border-rule bg-white px-3 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  >
                    <option>Father</option>
                    <option>Mother</option>
                    <option>Spouse</option>
                    <option>Sibling</option>
                    <option>Guardian</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Contact Phone
                  </label>
                  <input
                    type="tel"
                    value={emergencyContactPhone}
                    onChange={(e) => setEmergencyContactPhone(e.target.value)}
                    className="w-full border border-rule px-3 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Present Full Address *
                </label>
                <input
                  type="text"
                  value={presentAddress}
                  onChange={(e) => setPresentAddress(e.target.value)}
                  placeholder="House, Road, Area, City"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Permanent Full Address *
                </label>
                <input
                  type="text"
                  value={permanentAddress}
                  onChange={(e) => setPermanentAddress(e.target.value)}
                  placeholder="Village / Town, District, Division"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  City / Bureau Location *
                </label>
                <input
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Dhaka, London, Geneva"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Postal / ZIP Code
                </label>
                <input
                  type="text"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
              <DocUploadBox
                label="Address Verification Document"
                hint="Utility bill, bank statement, or tenancy agreement"
                value={documents.addressDocUrl}
                required
                loading={uploadingKey === 'addressDoc'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'addressDoc', (url) =>
                    setDocuments((d) => ({ ...d, addressDocUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, addressDocUrl: undefined }))}
              />
              <DocUploadBox
                label="Additional Residence / Work Photo (Optional)"
                hint="Optional supporting photo or office ID"
                value={documents.extraPhotoUrl}
                loading={uploadingKey === 'extraPhoto'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'extraPhoto', (url) =>
                    setDocuments((d) => ({ ...d, extraPhotoUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, extraPhotoUrl: undefined }))}
              />
            </div>
          </div>
        )}

        {/* STEP 3: IDENTITY VERIFICATION (KYC) */}
        {step === 3 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-ink">
                Step 3: Identity Verification (NID / Passport / Driving License)
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Upload clear photographs of your valid government-issued identity document
                and a selfie holding the document.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {(
                ['NID Card', 'Passport', 'Driving License'] as IdentityDocType[]
              ).map((docType) => (
                <button
                  key={docType}
                  type="button"
                  onClick={() => setIdentityDocType(docType)}
                  className={`cursor-pointer border px-4 py-3.5 text-center text-sm font-bold transition-colors ${
                    identityDocType === docType
                      ? 'border-bulletin bg-bulletin text-white'
                      : 'border-rule bg-paper-soft text-ink hover:border-bulletin'
                  }`}
                >
                  {docType}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  {identityDocType} Number *
                </label>
                <input
                  type="text"
                  value={identityDocNumber}
                  onChange={(e) => setIdentityDocNumber(e.target.value)}
                  placeholder={`Enter official ${identityDocType} number`}
                  className="w-full border border-rule px-3.5 py-2.5 font-mono text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Expiry Date (if applicable)
                </label>
                <input
                  type="date"
                  value={identityExpiry}
                  onChange={(e) => setIdentityExpiry(e.target.value)}
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <DocUploadBox
                label={`${identityDocType} Front Side`}
                hint="All corners & text clearly readable"
                value={documents.idFrontUrl}
                required
                loading={uploadingKey === 'idFront'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'idFront', (url) =>
                    setDocuments((d) => ({ ...d, idFrontUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, idFrontUrl: undefined }))}
              />
              <DocUploadBox
                label={`${identityDocType} Back Side`}
                hint={
                  identityDocType === 'Passport'
                    ? 'Optional for Passport bio-page'
                    : 'Address & barcode clearly readable'
                }
                value={documents.idBackUrl}
                required={identityDocType !== 'Passport'}
                loading={uploadingKey === 'idBack'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'idBack', (url) =>
                    setDocuments((d) => ({ ...d, idBackUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, idBackUrl: undefined }))}
              />
              <DocUploadBox
                label="Live Selfie Holding ID"
                hint="Your face & ID clearly visible together"
                value={documents.selfieWithIdUrl}
                required
                loading={uploadingKey === 'selfieWithId'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'selfieWithId', (url) =>
                    setDocuments((d) => ({ ...d, selfieWithIdUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, selfieWithIdUrl: undefined }))}
              />
            </div>
          </div>
        )}

        {/* STEP 4: EDUCATION, 20 POSITIONS & CERTIFICATES */}
        {step === 4 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-ink">
                Step 4: Desired Position & Academic Qualifications
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Choose from our 20 editorial positions. Minimum Honours / Bachelor&apos;s
                degree and strong English writing proficiency are required.
              </p>
            </div>

            <div>
              <label className="mb-2 flex items-center gap-1.5 text-xs font-bold text-ink">
                <Briefcase className="h-4 w-4 text-bulletin" />
                <span>Select Desired Position (20 Official Roles) *</span>
              </label>
              <div className="grid max-h-[260px] grid-cols-1 gap-2 overflow-y-auto border border-rule bg-paper-soft p-3 sm:grid-cols-2">
                {REPORTER_POSITIONS.map((pos, idx) => {
                  const active = selectedPosition === pos.title;
                  return (
                    <button
                      key={pos.title}
                      type="button"
                      onClick={() => setSelectedPosition(pos.title)}
                      className={`flex cursor-pointer items-center justify-between gap-2 border px-3 py-2.5 text-left text-xs transition-colors ${
                        active
                          ? 'border-bulletin bg-bulletin text-white'
                          : 'border-rule bg-white text-ink hover:border-bulletin'
                      }`}
                    >
                      <span className="truncate font-semibold">
                        {idx + 1}. {pos.title}
                      </span>
                      <span
                        className={`shrink-0 text-[10px] ${
                          active ? 'text-[#f7d5df]' : 'text-ink-muted'
                        }`}
                      >
                        {pos.level}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Primary Beat / Category
                </label>
                <select
                  value={beat}
                  onChange={(e) => setBeat(e.target.value)}
                  className="w-full border border-rule bg-white px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                >
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Highest Academic Degree * (Min. Honours)
                </label>
                <select
                  value={highestDegree}
                  onChange={(e) => setHighestDegree(e.target.value)}
                  className="w-full border border-rule bg-white px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                >
                  <option>Bachelor of Arts (Honours)</option>
                  <option>Bachelor of Social Science (Honours)</option>
                  <option>Bachelor of Science (Honours)</option>
                  <option>BBA / Honours</option>
                  <option>Master of Arts (MA)</option>
                  <option>Master of Social Science (MSS)</option>
                  <option>Master of Science (MSc)</option>
                  <option>MBA</option>
                  <option>MPhil / PhD</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  University / Institution *
                </label>
                <input
                  type="text"
                  value={university}
                  onChange={(e) => setUniversity(e.target.value)}
                  placeholder="e.g. University of Dhaka / London"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Passing Year *
                  </label>
                  <input
                    type="text"
                    value={passingYear}
                    onChange={(e) => setPassingYear(e.target.value)}
                    placeholder="e.g. 2021"
                    className="w-full border border-rule px-3 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Major / Subject
                  </label>
                  <input
                    type="text"
                    value={majorSubject}
                    onChange={(e) => setMajorSubject(e.target.value)}
                    placeholder="Journalism / English"
                    className="w-full border border-rule px-3 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  English Proficiency *
                </label>
                <select
                  value={englishProficiency}
                  onChange={(e) => setEnglishProficiency(e.target.value)}
                  className="w-full border border-rule bg-white px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                >
                  <option>Native / Bilingual</option>
                  <option>Fluent / Professional</option>
                  <option>Advanced (C1 / IELTS 7+)</option>
                  <option>Upper Intermediate</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Prior Journalism Experience
                </label>
                <input
                  type="text"
                  value={experience}
                  onChange={(e) => setExperience(e.target.value)}
                  placeholder="Publications, desks, or years"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-ink">
                  Professional Biography (Displayed on Public Profile) *
                </label>
                <textarea
                  rows={3}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Briefly summarize your reporting focus in clear English…"
                  className="w-full border border-rule px-3.5 py-2.5 font-serif text-sm focus:border-bulletin focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <DocUploadBox
                label="Honours / Degree Certificate"
                hint="Official university certificate or transcript"
                value={documents.educationCertUrl}
                required
                loading={uploadingKey === 'educationCert'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'educationCert', (url) =>
                    setDocuments((d) => ({ ...d, educationCertUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, educationCertUrl: undefined }))}
              />
              <DocUploadBox
                label="CV / Resume Image"
                hint="Optional photo/scan of your CV"
                value={documents.cvDocUrl}
                loading={uploadingKey === 'cvDoc'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'cvDoc', (url) =>
                    setDocuments((d) => ({ ...d, cvDocUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, cvDocUrl: undefined }))}
              />
              <DocUploadBox
                label="English / Extra Certificate"
                hint="IELTS, Press Club, or Training Certificate"
                value={documents.extraCertUrl}
                loading={uploadingKey === 'extraCert'}
                onSelect={(f) =>
                  uploadApplicantAsset(f, 'extraCert', (url) =>
                    setDocuments((d) => ({ ...d, extraCertUrl: url })),
                  )
                }
                onClear={() => setDocuments((d) => ({ ...d, extraCertUrl: undefined }))}
              />
            </div>
          </div>
        )}

        {/* STEP 5: TERMS & CONDITIONS */}
        {step === 5 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-ink">
                Step 5: Terms, Conditions & Contributor Agreement
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Please read these terms carefully before submitting your application.
              </p>
            </div>

            <div className="space-y-4 border border-rule bg-paper-soft p-6 font-serif text-sm leading-relaxed text-ink-secondary">
              <div>
                <h3 className="font-sans text-xs font-bold tracking-wider text-bulletin">
                  1. NON-SALARIED CONTRIBUTOR STATUS
                </h3>
                <p className="mt-1">
                  Accredited Daily Bulletin reporters and contributors join on an{' '}
                  <strong className="text-ink">independent, non-salaried basis</strong>.
                  Holding a Press ID Card or publishing articles does not establish a
                  salaried employment contract. However, Daily Bulletin reserves the right
                  to offer paid or salaried contracts in the future at the company&apos;s
                  sole discretion based on editorial quality, consistency, and institutional
                  need.
                </p>
              </div>
              <div>
                <h3 className="font-sans text-xs font-bold tracking-wider text-bulletin">
                  2. PUBLISHING RIGHTS & ASSIGNED POSITION
                </h3>
                <p className="mt-1">
                  Editorial permissions and news posting capabilities are granted according
                  to the approved position assigned by the editorial board. Daily Bulletin
                  may revise or update your assigned position during review or thereafter.
                </p>
              </div>
              <div>
                <h3 className="font-sans text-xs font-bold tracking-wider text-bulletin">
                  3. PROFESSIONAL, ACADEMIC & ENGLISH STANDARDS
                </h3>
                <p className="mt-1">
                  Applicants must hold at least an Honours / Bachelor&apos;s degree (or
                  equivalent), demonstrate strong written English proficiency, verify all
                  sources prior to submission, and uphold strict journalistic ethics free of
                  plagiarism or defamation.
                </p>
              </div>
              <div>
                <h3 className="font-sans text-xs font-bold tracking-wider text-bulletin">
                  4. AUTHENTICITY OF SUBMITTED DOCUMENTS
                </h3>
                <p className="mt-1">
                  All uploaded identity documents (NID / Passport / Driving License),
                  address proofs, family information, and academic certificates must be
                  genuine. Submission of falsified credentials results in immediate and
                  permanent revocation of press accreditation.
                </p>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={agreeNonSalaried}
                  onChange={(e) => setAgreeNonSalaried(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#790026]"
                />
                <span>
                  I understand this is <strong>not a salaried position</strong>. I am
                  joining as an independent contributor, and Daily Bulletin may optionally
                  offer paid terms later at its discretion.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={agreeEducation}
                  onChange={(e) => setAgreeEducation(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#790026]"
                />
                <span>
                  I confirm that I hold at least an <strong>Honours / Bachelor&apos;s degree</strong>{' '}
                  and possess strong English reporting and writing proficiency.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={agreeStandards}
                  onChange={(e) => setAgreeStandards(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#790026]"
                />
                <span>
                  I agree to follow Daily Bulletin&apos;s professional editorial guidelines
                  and accept that publishing access corresponds to my assigned position.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={agreeAuthenticity}
                  onChange={(e) => setAgreeAuthenticity(e.target.checked)}
                  className="mt-1 h-4 w-4 accent-[#790026]"
                />
                <span>
                  I certify that all uploaded KYC documents, parent/family details, address
                  proofs, and academic certificates are authentic and accurate.
                </span>
              </label>
            </div>

            <div className="max-w-sm border-t border-rule pt-5">
              <label className="mb-1.5 block text-xs font-semibold text-ink">
                Create Account Password (used after approval)
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 4 characters"
                className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* STEP 6: REVIEW & SUBMIT */}
        {step === 6 && (
          <div className="space-y-6">
            <div>
              <h2 className="font-display text-2xl font-bold text-ink">
                Step 6: Review & Submit Application
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Confirm your personal, family, academic, and document uploads before sending
                them to the editorial desk.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div className="border border-rule p-5 text-xs">
                <h3 className="mb-3 flex items-center gap-1.5 font-bold text-bulletin">
                  <User className="h-4 w-4" /> Personal & Position
                </h3>
                <dl className="space-y-1.5">
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Full Name</dt>
                    <dd className="font-semibold text-ink">{name}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Email / Phone</dt>
                    <dd className="text-ink">{email} · {phone}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Requested Role</dt>
                    <dd className="font-bold text-bulletin">{selectedPosition}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Beat / Bureau</dt>
                    <dd className="text-ink">{beat} · {location}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Education</dt>
                    <dd className="text-ink">{highestDegree} ({passingYear})</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">English Level</dt>
                    <dd className="text-ink">{englishProficiency}</dd>
                  </div>
                </dl>
              </div>

              <div className="border border-rule p-5 text-xs">
                <h3 className="mb-3 flex items-center gap-1.5 font-bold text-bulletin">
                  <MapPin className="h-4 w-4" /> Family, Address & ID
                </h3>
                <dl className="space-y-1.5">
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Father&apos;s Name</dt>
                    <dd className="font-semibold text-ink">{fatherName}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">Mother&apos;s Name</dt>
                    <dd className="font-semibold text-ink">{motherName}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-ink-muted">ID Document</dt>
                    <dd className="font-mono font-semibold text-ink">
                      {identityDocType}: {identityDocNumber}
                    </dd>
                  </div>
                  <div className="pt-1">
                    <dt className="text-ink-muted">Present Address</dt>
                    <dd className="text-ink">{presentAddress}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="border border-rule bg-paper-soft p-5">
              <div className="mb-3 flex items-center gap-1.5 text-xs font-bold text-ink">
                <ShieldCheck className="h-4 w-4 text-emerald-700" />
                <span>Uploaded Verification Documents</span>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
                {[
                  { label: 'Portrait', url: avatarUrl },
                  { label: 'ID Front', url: documents.idFrontUrl },
                  { label: 'ID Back', url: documents.idBackUrl },
                  { label: 'Selfie + ID', url: documents.selfieWithIdUrl },
                  { label: 'Address Proof', url: documents.addressDocUrl },
                  { label: 'Degree Cert.', url: documents.educationCertUrl },
                ]
                  .filter((d) => Boolean(d.url))
                  .map((doc) => (
                    <div key={doc.label} className="border border-rule bg-white p-1.5 text-center">
                      <img
                        src={doc.url}
                        alt={doc.label}
                        className="aspect-[4/3] w-full object-cover"
                      />
                      <span className="mt-1 block text-[10px] font-semibold text-ink-muted">
                        {doc.label}
                      </span>
                    </div>
                  ))}
              </div>
            </div>
          </div>
        )}

        {/* Wizard Navigation Buttons */}
        <div className="mt-8 flex items-center justify-between border-t border-rule pt-6">
          <button
            type="button"
            onClick={step === 1 ? onBack : handlePrev}
            className="inline-flex cursor-pointer items-center gap-2 border border-rule px-5 py-2.5 text-sm font-semibold text-ink hover:border-bulletin hover:text-bulletin"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{step === 1 ? 'Cancel' : 'Previous Page'}</span>
          </button>

          {step < 6 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-6 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
            >
              <span>Next Step</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={handleFinalSubmit}
              className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-7 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
            >
              <BadgeCheck className="h-4 w-4" />
              <span>Submit Complete Application</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
