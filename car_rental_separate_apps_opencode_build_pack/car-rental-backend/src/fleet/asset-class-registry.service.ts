import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AssetClassRegistry, AssetClassRegistryDocument } from './schemas/asset-class-registry.schema';
import { CompanySettings, CompanySettingsDocument } from '../settings/schemas/company-settings.schema';

type JsonSchema = Record<string, any>;

const CAR_SCHEMA: JsonSchema = {
  type: 'object',
  required: [],
  properties: {
    seats: { type: 'number', minimum: 1, maximum: 60, label: 'Seats' },
    fuelType: { type: 'string', enum: ['Petrol', 'Diesel', 'CNG', 'Electric', 'Hybrid'], label: 'Fuel type' },
    transmission: { type: 'string', enum: ['Automatic', 'Manual'], label: 'Transmission' },
    ac: { type: 'boolean', label: 'Air conditioned' },
    luggage: { type: 'number', minimum: 0, maximum: 20, label: 'Luggage capacity' },
    selfDrive: { type: 'boolean', label: 'Available for self-drive' },
    chassisNo: { type: 'string', maxLength: 40, label: 'Chassis number' },
    engineNo: { type: 'string', maxLength: 40, label: 'Engine number' },
  },
};

const BIKE_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['cc', 'helmetCount'],
  properties: {
    cc: { type: 'number', minimum: 50, maximum: 2000, label: 'Engine (cc)' },
    helmetCount: { type: 'number', minimum: 1, maximum: 4, label: 'Helmets included' },
    licenceClass: { type: 'string', enum: ['MCWG', 'MCWOG'], label: 'Licence class' },
    topBox: { type: 'boolean', label: 'Top box' },
    sideBags: { type: 'boolean', label: 'Side bags' },
    kmCapPerDay: { type: 'number', minimum: 0, label: 'KM cap per day' },
  },
};

const THREE_WHEELER_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['mode', 'seats'],
  properties: {
    mode: { type: 'string', enum: ['passenger', 'goods'], label: 'Passenger / goods' },
    seats: { type: 'number', minimum: 1, maximum: 6, label: 'Seats / capacity' },
    permitType: { type: 'string', enum: ['contract', 'stage', 'goods'], label: 'Permit type' },
    cng: { type: 'boolean', label: 'CNG' },
  },
};

const TEMPO_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['seats', 'ac'],
  properties: {
    seats: { type: 'number', minimum: 9, maximum: 17, label: 'Seats' },
    ac: { type: 'boolean', label: 'Air conditioned' },
    luggage: { type: 'number', minimum: 0, maximum: 30, label: 'Luggage capacity' },
    permitType: { type: 'string', enum: ['contract', 'stage'], label: 'Permit type' },
    driverBadgeRequired: { type: 'boolean', label: 'Driver badge required' },
  },
};

const BUS_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['seats', 'seatLayout', 'permitType'],
  properties: {
    seats: { type: 'number', minimum: 10, maximum: 60, label: 'Seats' },
    seatLayout: { type: 'string', enum: ['2x2', '3x2', 'sleeper', 'mixed'], label: 'Seat layout' },
    ac: { type: 'boolean', label: 'Air conditioned' },
    permitType: { type: 'string', enum: ['contract', 'stage'], label: 'Permit type' },
    gps: { type: 'boolean', label: 'AIS-140 GPS fitted' },
    speedGovernor: { type: 'boolean', label: 'Speed governor fitted' },
    conductorRequired: { type: 'boolean', label: 'Conductor required' },
    routeName: { type: 'string', maxLength: 120, label: 'Route / contract name' },
  },
};

const TRUCK_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['tonnage', 'bodyType', 'axles'],
  properties: {
    tonnage: { type: 'number', minimum: 1, maximum: 40, label: 'Tonnage' },
    bodyType: { type: 'string', enum: ['Open', 'Container', 'Flatbed', 'Tanker', 'Tipper', 'Refrigerated'], label: 'Body type' },
    axles: { type: 'number', minimum: 2, maximum: 10, label: 'Axles' },
    payloadKg: { type: 'number', minimum: 0, label: 'Payload (kg)' },
    permitType: { type: 'string', enum: ['national', 'state', 'local'], label: 'Permit type' },
    goodsType: { type: 'string', maxLength: 80, label: 'Goods type' },
  },
};

const TRAILER_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['capacityT', 'axles', 'coupling'],
  properties: {
    capacityT: { type: 'number', minimum: 1, maximum: 60, label: 'Capacity (T)' },
    axles: { type: 'number', minimum: 1, maximum: 8, label: 'Axles' },
    coupling: { type: 'string', enum: ['fifthWheel', 'ball', 'pintle'], label: 'Coupling type' },
    containerNo: { type: 'string', maxLength: 20, label: 'Container number' },
    tractorRegistration: { type: 'string', maxLength: 20, label: 'Tractor registration' },
  },
};

const JCB_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['operatingWeightT', 'bucketCapacityM3'],
  properties: {
    operatingWeightT: { type: 'number', minimum: 1, maximum: 60, label: 'Operating weight (T)' },
    bucketCapacityM3: { type: 'number', minimum: 0.1, maximum: 10, label: 'Bucket capacity (m³)' },
    diggingDepthM: { type: 'number', minimum: 0, maximum: 20, label: 'Digging depth (m)' },
    attachments: { type: 'array', items: { type: 'string' }, label: 'Attachments' },
    siteRequired: { type: 'boolean', label: 'Project site required' },
  },
};

const CRANE_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['liftingCapacityT', 'boomLengthM'],
  properties: {
    liftingCapacityT: { type: 'number', minimum: 1, maximum: 1000, label: 'Lifting capacity (T)' },
    boomLengthM: { type: 'number', minimum: 5, maximum: 150, label: 'Boom length (m)' },
    radiusM: { type: 'number', minimum: 1, maximum: 100, label: 'Working radius (m)' },
    loadChart: { type: 'string', maxLength: 2000, label: 'Load chart notes' },
    roadMovePermit: { type: 'boolean', label: 'Road-move permit required' },
    crewRequired: { type: 'boolean', label: 'Rigger / crew required' },
  },
};

const EQUIPMENT_SCHEMA: JsonSchema = {
  type: 'object',
  required: ['equipmentType', 'meterType'],
  properties: {
    equipmentType: { type: 'string', maxLength: 80, label: 'Equipment type' },
    meterType: { type: 'string', enum: ['km', 'hours'], label: 'Meter type' },
    capacity: { type: 'string', maxLength: 80, label: 'Capacity / rating' },
    attachments: { type: 'array', items: { type: 'string' }, label: 'Attachments' },
    siteRequired: { type: 'boolean', label: 'Project site required' },
  },
};

const DEFAULTS = [
  {
    code: 'car',
    label: 'Car / SUV / Sedan',
    attrSchema: CAR_SCHEMA,
    requiredCompliance: ['rc', 'insurance', 'puc'],
    operatorQualification: ['LMV or HMV'],
    bookingTemplate: 'car_self_drive',
    defaultRateUnits: ['hour', 'day', 'km'],
    meterType: 'km',
  },
  {
    code: 'bike',
    label: 'Bike / Scooter',
    attrSchema: BIKE_SCHEMA,
    requiredCompliance: ['rc', 'insurance', 'puc'],
    operatorQualification: ['MCWG'],
    bookingTemplate: 'bike_self_drive',
    defaultRateUnits: ['hour', 'day', 'km'],
    meterType: 'km',
  },
  {
    code: 'threeWheeler',
    label: 'Auto / Three-wheeler',
    attrSchema: THREE_WHEELER_SCHEMA,
    requiredCompliance: ['rc', 'insurance', 'puc', 'permit_contract'],
    operatorQualification: ['Badge'],
    bookingTemplate: 'three_wheeler_hop',
    defaultRateUnits: ['hour', 'day', 'km'],
    meterType: 'km',
  },
  {
    code: 'tempo',
    label: 'Tempo / Traveller',
    attrSchema: TEMPO_SCHEMA,
    requiredCompliance: ['rc', 'insurance', 'puc', 'permit_contract'],
    operatorQualification: ['HMV', 'Badge'],
    bookingTemplate: 'tempo_group',
    defaultRateUnits: ['day', 'km'],
    meterType: 'km',
  },
  {
    code: 'bus',
    label: 'Bus / Coach',
    attrSchema: BUS_SCHEMA,
    requiredCompliance: ['rc', 'insurance', 'puc', 'fitness', 'permit_contract', 'speed_governor', 'gps'],
    operatorQualification: ['HMV', 'Bus Badge'],
    bookingTemplate: 'bus_route',
    defaultRateUnits: ['day', 'km'],
    meterType: 'km',
  },
  {
    code: 'truck',
    label: 'Truck / Lorry',
    attrSchema: TRUCK_SCHEMA,
    requiredCompliance: ['rc', 'insurance', 'puc', 'fitness', 'permit_national'],
    operatorQualification: ['HMV'],
    bookingTemplate: 'truck_trip',
    defaultRateUnits: ['trip', 'ton', 'km'],
    meterType: 'km',
  },
  {
    code: 'trailer',
    label: 'Trailer / Container',
    attrSchema: TRAILER_SCHEMA,
    requiredCompliance: ['insurance', 'fitness', 'road_tax'],
    operatorQualification: ['HMV'],
    bookingTemplate: 'trailer_trip',
    defaultRateUnits: ['trip', 'day'],
    meterType: 'km',
  },
  {
    code: 'jcb',
    label: 'JCB / Excavator',
    attrSchema: JCB_SCHEMA,
    requiredCompliance: ['insurance', 'operator_cert', 'site_safety'],
    operatorQualification: ['JCB Operator'],
    bookingTemplate: 'equipment_hourly',
    defaultRateUnits: ['hour', 'day'],
    meterType: 'hours',
  },
  {
    code: 'crane',
    label: 'Crane',
    attrSchema: CRANE_SCHEMA,
    requiredCompliance: ['insurance', 'permit_road_move', 'operator_cert', 'rigger_cert'],
    operatorQualification: ['Crane Operator', 'Rigger'],
    bookingTemplate: 'crane_lift',
    defaultRateUnits: ['hour', 'lift'],
    meterType: 'hours',
  },
  {
    code: 'equipment',
    label: 'Other equipment',
    attrSchema: EQUIPMENT_SCHEMA,
    requiredCompliance: ['insurance', 'operator_cert'],
    operatorQualification: ['Certified Operator'],
    bookingTemplate: 'equipment_hourly',
    defaultRateUnits: ['hour', 'day'],
    meterType: 'hours',
  },
];

@Injectable()
export class AssetClassRegistryService {
  constructor(
    @InjectModel(AssetClassRegistry.name)
    private readonly model: Model<AssetClassRegistryDocument>,
    @InjectModel(CompanySettings.name)
    private readonly settings: Model<CompanySettingsDocument>,
  ) {}

  async ensureDefaults(): Promise<void> {
    const count = await this.model.countDocuments({ companyId: { $exists: false } });
    if (count > 0) return;
    await this.model.insertMany(DEFAULTS.map((d) => ({ ...d, companyId: null, active: true })), {
      ordered: false,
    }).catch(() => null);
  }

  async list(companyId?: string, opts: { all?: boolean } = {}): Promise<any[]> {
    await this.ensureDefaults();
    const rows = await this.model
      .find({
        $or: [{ companyId: null }, { companyId: { $exists: false } }, ...(companyId ? [{ companyId }] : [])],
        active: true,
      })
      .lean();
    const byCode = new Map<string, any>();
    for (const row of rows as any[]) {
      if (!row.companyId) byCode.set(row.code, row);
    }
    for (const row of rows as any[]) {
      if (row.companyId) byCode.set(row.code, { ...byCode.get(row.code), ...row });
    }
    const result = [...byCode.values()].sort((a, b) => a.label.localeCompare(b.label));
    if (opts.all || !companyId) return result;
    const settings: any = await this.settings
      .findOne({ companyId })
      .select('enabledAssetClasses')
      .lean();
    const enabled = settings?.enabledAssetClasses;
    if (Array.isArray(enabled) && enabled.length > 0) {
      return result.filter((row) => enabled.includes(row.code));
    }
    return result;
  }

  async assertEnabled(companyId: string | undefined, code: string): Promise<void> {
    if (!companyId) return;
    const settings: any = await this.settings
      .findOne({ companyId })
      .select('enabledAssetClasses')
      .lean();
    const enabled = settings?.enabledAssetClasses;
    if (Array.isArray(enabled) && enabled.length > 0 && !enabled.includes(code)) {
      throw new BadRequestException(
        `Asset class '${code}' is not enabled for this business. Enable it in Company Settings first.`,
      );
    }
  }

  async get(companyId: string | undefined, code: string): Promise<any> {
    const list = await this.list(companyId, { all: true });
    const found = list.find((c) => c.code === code);
    if (!found) throw new NotFoundException(`Unknown asset class '${code}'`);
    return found;
  }

  async validateAsset(companyId: string | undefined, assetClass: string, attrs: Record<string, any> | undefined): Promise<void> {
    const def = await this.get(companyId, assetClass);
    const data = attrs ?? {};
    const errors = validateSchema(def.attrSchema, data);
    if (errors.length) {
      throw new BadRequestException(`Invalid ${def.label} attributes: ${errors.join('; ')}`);
    }
  }
}

/**
 * Small JSON-schema validator for the subset used by asset classes.
 * Avoids adding a runtime dependency while still giving precise errors.
 */
export function validateSchema(schema: JsonSchema, data: Record<string, any>, path = ''): string[] {
  const errors: string[] = [];
  const label = (key: string) => path ? `${path}.${key}` : key;

  if (schema.type === 'object') {
    const required: string[] = schema.required ?? [];
    for (const key of required) {
      const v = data?.[key];
      if (v === undefined || v === null || v === '') {
        errors.push(`${label(key)} is required`);
      }
    }
    for (const [key, propSchema] of Object.entries<JsonSchema>(schema.properties ?? {})) {
      const value = data?.[key];
      if (value === undefined || value === null || value === '') continue;
      const keyPath = label(key);
      if (propSchema.type === 'number') {
        const n = Number(value);
        if (!Number.isFinite(n)) errors.push(`${keyPath} must be a number`);
        else {
          if (propSchema.minimum !== undefined && n < propSchema.minimum) errors.push(`${keyPath} must be ≥ ${propSchema.minimum}`);
          if (propSchema.maximum !== undefined && n > propSchema.maximum) errors.push(`${keyPath} must be ≤ ${propSchema.maximum}`);
        }
      } else if (propSchema.type === 'boolean') {
        if (typeof value !== 'boolean') errors.push(`${keyPath} must be true or false`);
      } else if (propSchema.type === 'array') {
        if (!Array.isArray(value)) errors.push(`${keyPath} must be a list`);
        else if (propSchema.items?.enum) {
          for (const item of value) {
            if (!propSchema.items.enum.includes(item)) errors.push(`${keyPath} contains an invalid value '${item}'`);
          }
        }
      } else {
        if (typeof value !== 'string') errors.push(`${keyPath} must be text`);
        else {
          if (propSchema.enum && !propSchema.enum.includes(value)) errors.push(`${keyPath} must be one of: ${propSchema.enum.join(', ')}`);
          if (propSchema.maxLength !== undefined && value.length > propSchema.maxLength) errors.push(`${keyPath} is too long`);
          if (propSchema.minLength !== undefined && value.length < propSchema.minLength) errors.push(`${keyPath} is too short`);
          if (propSchema.pattern && !new RegExp(propSchema.pattern).test(value)) errors.push(`${keyPath} has an invalid format`);
        }
      }
    }
  }
  return errors;
}
