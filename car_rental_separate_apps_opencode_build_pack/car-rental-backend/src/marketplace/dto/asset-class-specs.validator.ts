import {
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { validateAssetClassSpecs } from '../catalog/asset-class-specs';

/**
 * DTO-level validator for `specs`: validates provided fields against the
 * sibling `assetClass` property on the same payload. On update payloads that
 * omit `assetClass` the service validates the merged listing instead.
 */
@ValidatorConstraint({ name: 'assetClassSpecs', async: false })
export class AssetClassSpecsConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments): boolean {
    if (value === undefined || value === null) return true;
    const assetClass = (args.object as any)?.assetClass;
    if (!assetClass) return true;
    return validateAssetClassSpecs(String(assetClass), value).valid;
  }

  defaultMessage(args: ValidationArguments): string {
    const assetClass = String((args.object as any)?.assetClass || '');
    const result = validateAssetClassSpecs(assetClass, args.value);
    return result.errors[0] || `Invalid specs for ${assetClass || 'asset class'}`;
  }
}
