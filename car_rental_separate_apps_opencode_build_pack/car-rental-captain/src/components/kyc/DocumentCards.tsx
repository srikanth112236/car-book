import { CheckCircle2, ChevronDown, ChevronUp, CreditCard, ShieldCheck } from 'lucide-react-native';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { KycDocCards, VerifyFaceResponse } from '../../lib/kyc-api';
import { fonts, radii } from '../../theme/tokens';

function formatAddress(addr?: Record<string, any> | string | null): string {
  if (!addr) return '—';
  if (typeof addr === 'string') return addr;
  return (
    [addr.house, addr.street, addr.dist, addr.state, addr.pc]
      .filter((part) => Boolean(part && String(part).trim()))
      .join(', ') || '—'
  );
}

function CardField({
  label,
  value,
  dark = false,
}: {
  label: string;
  value?: string | null;
  dark?: boolean;
}) {
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, dark && styles.fieldLabelDark]}>{label}</Text>
      <Text style={[styles.fieldValue, dark && styles.fieldValueDark]} numberOfLines={2}>
        {value && String(value).trim() ? String(value) : '—'}
      </Text>
    </View>
  );
}

function VerifiedStamp({ label = 'VERIFIED', dark = false }: { label?: string; dark?: boolean }) {
  return (
    <View style={[styles.stamp, dark && styles.stampDark]}>
      <CheckCircle2 color={dark ? '#6EE7B7' : '#047857'} size={11} strokeWidth={2.8} />
      <Text style={[styles.stampText, dark && styles.stampTextDark]}>{label}</Text>
    </View>
  );
}

function CardChip({ dark = false }: { dark?: boolean }) {
  return (
    <View style={[styles.chip, dark && styles.chipDark]}>
      <View style={[styles.chipLine, dark && styles.chipLineDark]} />
    </View>
  );
}

export function DlDocumentCard({
  data,
  fallbackNumber,
  defaultExpanded = false,
}: {
  data?: KycDocCards['dl'];
  fallbackNumber?: string;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const hasMore = Boolean(
    data?.fatherOrHusbandName ||
      data?.state ||
      data?.bloodGroup ||
      data?.dateOfIssue ||
      data?.address,
  );
  return (
    <View style={[styles.card, styles.dlCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View style={styles.rowGap}>
          <CardChip dark />
          <View>
            <Text style={styles.issuerDark}>INDIA · SARATHI PARIVAHAN</Text>
            <Text style={styles.docTitleDark}>Driving Licence</Text>
          </View>
        </View>
        <VerifiedStamp label={data?.status?.toUpperCase() || 'VERIFIED'} dark />
      </View>
      <Text style={styles.primaryNumberDark}>{data?.dlNumber || fallbackNumber || '—'}</Text>
      <View style={styles.grid}>
        <CardField label="HOLDER" value={data?.name} dark />
        <CardField label="DOB" value={data?.dob} dark />
        <CardField label="NT VALID" value={data?.nonTransportValidTo} dark />
        <CardField label="TR VALID" value={data?.transportValidTo} dark />
      </View>
      {expanded ? (
        <View style={[styles.grid, styles.extraSectionDark]}>
          <CardField label="FATHER / HUSBAND" value={data?.fatherOrHusbandName} dark />
          <CardField label="STATE" value={data?.state} dark />
          <CardField label="BLOOD GROUP" value={data?.bloodGroup} dark />
          <CardField label="ISSUED" value={data?.dateOfIssue} dark />
          {data?.address ? <CardField label="ADDRESS" value={data.address} dark /> : null}
        </View>
      ) : null}
      {hasMore ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.expandBtnDark}
        >
          <Text style={styles.expandTextDark}>
            {expanded ? 'Hide details' : 'Full DL details'}
          </Text>
          {expanded ? (
            <ChevronUp color="#CBD5E1" size={13} strokeWidth={2.5} />
          ) : (
            <ChevronDown color="#CBD5E1" size={13} strokeWidth={2.5} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

export function RcDocumentCard({
  data,
  fallbackNumber,
  defaultExpanded = false,
}: {
  data?: KycDocCards['rc'];
  fallbackNumber?: string;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const vehicle = [data?.maker, data?.model].filter(Boolean).join(' ');
  const hasMore = Boolean(
    data?.regAuthority ||
      data?.chassis ||
      data?.engine ||
      data?.normsType ||
      data?.insuranceCompany ||
      data?.permitNumber ||
      data?.financer ||
      data?.presentAddress,
  );
  return (
    <View style={[styles.card, styles.rcCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View>
          <Text style={styles.issuerEmerald}>VAHAN · MOTOR VEHICLES</Text>
          <Text style={styles.docTitleDark}>Registration Certificate</Text>
        </View>
        <VerifiedStamp label={data?.status?.toUpperCase() || 'ACTIVE'} dark />
      </View>
      <View style={styles.plateRow}>
        <View style={styles.plateBadge}>
          <Text style={styles.plateText}>{data?.regNo || fallbackNumber || '—'}</Text>
        </View>
        {data?.fuelType ? <Text style={styles.metaChipDark}>{data.fuelType}</Text> : null}
        {data?.vehicleCategory ? <Text style={styles.metaChipDark}>{data.vehicleCategory}</Text> : null}
        {data?.isCommercial === true ? <Text style={styles.metaChipDark}>COM</Text> : null}
      </View>
      <View style={styles.grid}>
        <CardField label="OWNER" value={data?.ownerName} dark />
        <CardField label="VEHICLE" value={vehicle || null} dark />
        <CardField label="FITNESS" value={data?.fitnessUpto} dark />
        <CardField label="INSURANCE" value={data?.insuranceUpto} dark />
        <CardField label="PUC" value={data?.puccUpto} dark />
        <CardField label="TAX" value={data?.taxUpto} dark />
      </View>
      {expanded ? (
        <View style={[styles.grid, styles.extraSectionEmerald]}>
          <CardField label="RTO" value={data?.regAuthority || data?.rtoCode} dark />
          <CardField label="REG DATE" value={data?.regDate} dark />
          <CardField
            label="OWNERS"
            value={data?.ownerCount != null ? String(data.ownerCount) : null}
            dark
          />
          <CardField label="FATHER NAME" value={data?.ownerFatherName} dark />
          <CardField label="CLASS" value={data?.vehicleClass} dark />
          <CardField
            label="COLOUR / SEATS"
            value={
              [
                data?.vehicleColour,
                data?.seatCapacity != null ? `${data.seatCapacity}s` : null,
              ]
                .filter(Boolean)
                .join(' · ') || null
            }
            dark
          />
          <CardField label="NORMS" value={data?.normsType} dark />
          <CardField label="MFG" value={data?.manufacturingMonthYear} dark />
          <CardField label="CHASSIS" value={data?.chassis} dark />
          <CardField label="ENGINE" value={data?.engine} dark />
          <CardField label="INSURER" value={data?.insuranceCompany} dark />
          <CardField label="POLICY" value={data?.insurancePolicyNumber} dark />
          <CardField label="PUC NO" value={data?.puccNumber} dark />
          <CardField
            label="FINANCER"
            value={
              data?.financed ? data?.financer || 'Yes' : data?.financed === false ? 'No' : null
            }
            dark
          />
          <CardField
            label="PERMIT"
            value={
              [data?.permitNumber, data?.permitValidUpto ? `till ${data.permitValidUpto}` : null]
                .filter(Boolean)
                .join(' ') || null
            }
            dark
          />
          <CardField
            label="NAT. PERMIT"
            value={
              [
                data?.nationalPermitNumber,
                data?.nationalPermitUpto ? `till ${data.nationalPermitUpto}` : null,
              ]
                .filter(Boolean)
                .join(' ') || null
            }
            dark
          />
          {data?.presentAddress ? <CardField label="ADDRESS" value={data.presentAddress} dark /> : null}
        </View>
      ) : null}
      {hasMore ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setExpanded((prev) => !prev)}
          style={styles.expandBtnEmerald}
        >
          <Text style={styles.expandTextEmerald}>
            {expanded ? 'Hide details' : 'Full RC details'}
          </Text>
          {expanded ? (
            <ChevronUp color="#A7F3D0" size={13} strokeWidth={2.5} />
          ) : (
            <ChevronDown color="#A7F3D0" size={13} strokeWidth={2.5} />
          )}
        </Pressable>
      ) : null}
    </View>
  );
}

export function AadhaarDocumentCard({ data }: { data: NonNullable<KycDocCards['aadhaar']> }) {
  return (
    <View style={[styles.card, styles.aadhaarCard]}>
      <View style={styles.tricolorBar}>
        <View style={[styles.stripe, styles.stripeOrange]} />
        <View style={[styles.stripe, styles.stripeWhite]} />
        <View style={[styles.stripe, styles.stripeGreen]} />
      </View>
      <View style={styles.cardTopBar}>
        <View style={styles.rowGap}>
          <ShieldCheck color="#0F766E" size={15} strokeWidth={2.4} />
          <View>
            <Text style={styles.issuer}>UIDAI · DIGILOCKER</Text>
            <Text style={styles.docTitle}>Aadhaar Identity</Text>
          </View>
        </View>
        <VerifiedStamp />
      </View>
      <Text style={styles.primaryNumber}>{data.maskedAadhaar || 'XXXXXXXX----'}</Text>
      <View style={styles.grid}>
        <CardField label="NAME" value={data.name} />
        <CardField label="DOB / GENDER" value={[data.dob, data.gender].filter(Boolean).join(' · ')} />
      </View>
      <CardField label="ADDRESS" value={formatAddress(data.address)} />
    </View>
  );
}

export function BankDocumentCard({
  data,
  fallbackMasked,
}: {
  data?: KycDocCards['bank'];
  fallbackMasked?: string;
}) {
  return (
    <View style={[styles.card, styles.bankCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View style={styles.rowGap}>
          <CreditCard color="#E2E8F0" size={15} strokeWidth={2.3} />
          <View>
            <Text style={styles.issuerDark}>PAYOUT BANK · PENNY DROP</Text>
            <Text style={styles.docTitleDark}>Verified Account</Text>
          </View>
        </View>
        <VerifiedStamp dark />
      </View>
      <Text style={styles.primaryNumberDark}>{data?.accountMasked || fallbackMasked || '—'}</Text>
      <View style={styles.grid}>
        <CardField label="HOLDER" value={data?.accountHolderName} dark />
        <CardField label="IFSC" value={data?.ifscCode} dark />
      </View>
    </View>
  );
}

export function SelfieDocumentCard({ result }: { result: VerifyFaceResponse }) {
  return (
    <View style={[styles.card, styles.selfieCard]}>
      <View style={styles.cardTopBar}>
        <View>
          <Text style={styles.issuerEmerald}>BIOMETRIC LIVENESS</Text>
          <Text style={styles.docTitleDark}>Captain Selfie</Text>
        </View>
        <VerifiedStamp label={result.verified ? 'LIVE' : 'RETRY'} dark />
      </View>
      <View style={styles.grid}>
        <CardField
          label="LIVENESS"
          value={result.livenessScore !== null ? `${Math.round(result.livenessScore)}%` : '—'}
          dark
        />
        <CardField label="CONFIDENCE" value={result.confidence?.toUpperCase() ?? '—'} dark />
      </View>
    </View>
  );
}

export function PanDocumentCard({
  number,
  status = 'VERIFIED',
  verifiedOn,
  provider,
}: {
  number?: string | null;
  status?: string;
  verifiedOn?: string | null;
  provider?: string | null;
}) {
  return (
    <View style={[styles.card, styles.panCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View style={styles.rowGap}>
          <CardChip dark />
          <View>
            <Text style={styles.issuerPan}>INDIA · INCOME TAX DEPT</Text>
            <Text style={styles.docTitleDark}>Permanent Account (PAN)</Text>
          </View>
        </View>
        <VerifiedStamp label={status.toUpperCase()} dark />
      </View>
      <Text style={styles.primaryNumberDark}>{number || '—'}</Text>
      <View style={styles.grid}>
        <CardField label="VERIFIED ON" value={verifiedOn} dark />
        <CardField label="PROVIDER" value={provider} dark />
      </View>
    </View>
  );
}

export function InsuranceDocumentCard({
  company,
  policyNumber,
  validUpto,
  regNo,
  status = 'VERIFIED',
}: {
  company?: string | null;
  policyNumber?: string | null;
  validUpto?: string | null;
  regNo?: string | null;
  status?: string;
}) {
  return (
    <View style={[styles.card, styles.insuranceCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View>
          <Text style={styles.issuerTeal}>MOTOR INSURANCE · POLICY</Text>
          <Text style={styles.docTitleDark}>Insurance Certificate</Text>
        </View>
        <VerifiedStamp label={status.toUpperCase()} dark />
      </View>
      <Text style={styles.primaryNumberDark}>{policyNumber || '—'}</Text>
      <View style={styles.grid}>
        <CardField label="INSURER" value={company} dark />
        <CardField label="VALID UPTO" value={validUpto} dark />
        {regNo ? <CardField label="VEHICLE NO" value={regNo} dark /> : null}
      </View>
    </View>
  );
}

export function PucDocumentCard({
  puccNumber,
  validUpto,
  regNo,
  normsType,
  status = 'VERIFIED',
}: {
  puccNumber?: string | null;
  validUpto?: string | null;
  regNo?: string | null;
  normsType?: string | null;
  status?: string;
}) {
  return (
    <View style={[styles.card, styles.pucCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View>
          <Text style={styles.issuerEmerald}>EMISSION · VAHAN</Text>
          <Text style={styles.docTitleDark}>PUC Certificate</Text>
        </View>
        <VerifiedStamp label={status.toUpperCase()} dark />
      </View>
      <Text style={styles.primaryNumberDark}>{puccNumber || '—'}</Text>
      <View style={styles.grid}>
        <CardField label="VALID UPTO" value={validUpto} dark />
        <CardField label="VEHICLE NO" value={regNo} dark />
        {normsType ? <CardField label="NORMS" value={normsType} dark /> : null}
      </View>
    </View>
  );
}

export function PermitDocumentCard({
  permitType,
  permitNumber,
  validUpto,
  region,
  regNo,
  status = 'VERIFIED',
}: {
  permitType?: string | null;
  permitNumber?: string | null;
  validUpto?: string | null;
  region?: string | null;
  regNo?: string | null;
  status?: string;
}) {
  return (
    <View style={[styles.card, styles.permitCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View>
          <Text style={styles.issuerAmber}>TRANSPORT · RTO</Text>
          <Text style={styles.docTitleDark}>Commercial Permit</Text>
        </View>
        <VerifiedStamp label={status.toUpperCase()} dark />
      </View>
      <Text style={styles.primaryNumberDark}>{permitNumber || '—'}</Text>
      <View style={styles.grid}>
        <CardField label="TYPE" value={permitType} dark />
        <CardField label="VALID UPTO" value={validUpto} dark />
        <CardField label="REGION" value={region} dark />
        {regNo ? <CardField label="VEHICLE NO" value={regNo} dark /> : null}
      </View>
    </View>
  );
}

export function SelfieRecordCard({
  status = 'VERIFIED',
  verifiedOn,
  provider,
}: {
  status?: string;
  verifiedOn?: string | null;
  provider?: string | null;
}) {
  return (
    <View style={[styles.card, styles.selfieCard]}>
      <View style={styles.topSheenDark} />
      <View style={styles.cardTopBar}>
        <View>
          <Text style={styles.issuerEmerald}>BIOMETRIC LIVENESS</Text>
          <Text style={styles.docTitleDark}>Pilot Selfie</Text>
        </View>
        <VerifiedStamp label={status.toUpperCase()} dark />
      </View>
      <View style={styles.grid}>
        <CardField label="VERIFIED ON" value={verifiedOn} dark />
        <CardField label="PROVIDER" value={provider} dark />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: radii.lg,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderBottomWidth: 3.5,
    overflow: 'hidden',
    shadowColor: '#020617',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 4,
  },
  topSheenDark: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
  },
  dlCard: {
    backgroundColor: '#1E293B',
    borderColor: '#334155',
    borderBottomColor: '#0F172A',
  },
  rcCard: {
    backgroundColor: '#06281F',
    borderColor: '#0F4C3A',
    borderBottomColor: '#02150F',
  },
  bankCard: {
    backgroundColor: '#111827',
    borderColor: '#374151',
    borderBottomColor: '#030712',
  },
  selfieCard: {
    backgroundColor: '#064E3B',
    borderColor: '#047857',
    borderBottomColor: '#022C22',
  },
  panCard: {
    backgroundColor: '#172554',
    borderColor: '#1E40AF',
    borderBottomColor: '#0F172A',
  },
  insuranceCard: {
    backgroundColor: '#134E4A',
    borderColor: '#0F766E',
    borderBottomColor: '#042F2E',
  },
  pucCard: {
    backgroundColor: '#064E3B',
    borderColor: '#059669',
    borderBottomColor: '#022C22',
  },
  permitCard: {
    backgroundColor: '#292524',
    borderColor: '#57534E',
    borderBottomColor: '#0C0A09',
  },
  aadhaarCard: {
    backgroundColor: '#FFFDFB',
    borderColor: '#FDBA74',
    borderBottomColor: '#EA580C',
    paddingTop: 0,
  },
  tricolorBar: { flexDirection: 'row', height: 4, marginHorizontal: -12, marginBottom: 4 },
  stripe: { flex: 1 },
  stripeOrange: { backgroundColor: '#EA580C' },
  stripeWhite: { backgroundColor: '#FFFFFF' },
  stripeGreen: { backgroundColor: '#15803D' },
  cardTopBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowGap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chip: {
    width: 24,
    height: 18,
    borderRadius: 4,
    backgroundColor: '#D4AF37',
    borderWidth: 1,
    borderColor: '#B8860B',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  chipDark: { backgroundColor: '#E5C158', borderColor: '#A16207' },
  chipLine: { height: 1, backgroundColor: '#854D0E' },
  chipLineDark: { backgroundColor: '#713F12' },
  issuer: { fontFamily: fonts.extrabold, fontSize: 8.5, letterSpacing: 0.7, color: '#64748B' },
  issuerDark: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.7,
    color: '#94A3B8',
  },
  issuerEmerald: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.7,
    color: '#6EE7B7',
  },
  issuerPan: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.7,
    color: '#93C5FD',
  },
  issuerTeal: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.7,
    color: '#5EEAD4',
  },
  issuerAmber: {
    fontFamily: fonts.extrabold,
    fontSize: 8.5,
    letterSpacing: 0.7,
    color: '#FCD34D',
  },
  docTitle: { fontFamily: fonts.bold, fontSize: 13.5, color: '#0F172A' },
  docTitleDark: { fontFamily: fonts.bold, fontSize: 13.5, color: '#F8FAFC' },
  stamp: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#DCFCE7',
    borderWidth: 1,
    borderColor: '#86EFAC',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  stampDark: {
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderColor: 'rgba(110, 231, 183, 0.45)',
  },
  stampText: { fontFamily: fonts.extrabold, fontSize: 9, color: '#047857', letterSpacing: 0.5 },
  stampTextDark: { color: '#6EE7B7' },
  primaryNumber: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    letterSpacing: 1,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  primaryNumberDark: {
    fontFamily: fonts.extrabold,
    fontSize: 15.5,
    letterSpacing: 1.1,
    color: '#F8FAFC',
    fontVariant: ['tabular-nums'],
  },
  plateRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  plateBadge: {
    backgroundColor: '#FACC15',
    borderWidth: 1.5,
    borderColor: '#0F172A',
    borderRadius: 5,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  plateText: {
    fontFamily: fonts.extrabold,
    fontSize: 13,
    letterSpacing: 1,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  metaChipDark: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: '#D1FAE5',
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  field: { minWidth: '45%', flex: 1, gap: 1 },
  fieldLabel: { fontFamily: fonts.extrabold, fontSize: 8, letterSpacing: 0.6, color: '#64748B' },
  fieldLabelDark: { color: 'rgba(203, 213, 225, 0.72)' },
  fieldValue: { fontFamily: fonts.bold, fontSize: 12, color: '#0F172A' },
  fieldValueDark: { color: '#F8FAFC' },
  extraSectionDark: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(148, 163, 184, 0.2)',
    paddingTop: 8,
  },
  extraSectionEmerald: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(110, 231, 183, 0.2)',
    paddingTop: 8,
  },
  expandBtnDark: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(148, 163, 184, 0.16)',
  },
  expandBtnEmerald: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(110, 231, 183, 0.16)',
  },
  expandTextDark: { fontFamily: fonts.bold, fontSize: 11, color: '#CBD5E1' },
  expandTextEmerald: { fontFamily: fonts.bold, fontSize: 11, color: '#A7F3D0' },
});
