import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Link } from 'react-router-dom';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';
import { ASSET_CLASS_SELECT_OPTIONS, bookingTypeForTripType, defaultCategoryForAssetClass } from '@/features/catalog/taxonomy';
import { collectTripTypeDefinitions, resolveTripTypeInCatalog, tripTypeDisplayLabel } from '@/features/catalog/tenant-catalog';
import { useServiceOfferings } from '@/features/catalog/hooks/useServiceOfferings';

/**
 * Trip fields adapt to the booking type AND the asset class:
 * - one-way: pickup + drop + when
 * - round-trip / outstation / manual-custom: + return/end date
 * - airport transfer: + flight number
 * - local package / hourly: pickup + hours, drop optional
 * - bus: passenger manifest + stops
 * - truck: consignor, consignee, load type, tonnage
 * - JCB / crane / equipment: project site
 * - trailer: container number
 */
export function TripSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch } = wizard;
  const type = state.bookingType;
  const { data: catalogue } = useServiceOfferings();
  const allOfferings = catalogue?.offerings ?? [];
  const enabledOfferings = allOfferings.filter((entry) => entry.enabled);
  const tripDefinitions = collectTripTypeDefinitions(allOfferings);
  const selectedOffering = enabledOfferings.find((entry) => entry.rentalModel === state.rentalModel) ?? null;
  const canonicalTrip = resolveTripTypeInCatalog(tripDefinitions, state.tripType);
  const tripTypeOptions = (selectedOffering
    ? selectedOffering.tripTypes
    : Array.from(new Set(enabledOfferings.flatMap((entry) => entry.tripTypes)))
  ).map((code) => ({ value: code, label: tripTypeDisplayLabel(tripDefinitions, code, { short: true }) }));
  const needsReturn = type === 'round-trip' || type === 'outstation' || canonicalTrip === 'round-trip' || canonicalTrip === 'outstation-roundtrip';
  const needsEnd = needsReturn || type === 'manual/custom';
  const isAirport = type === 'airport transfer' || Boolean(canonicalTrip && canonicalTrip.startsWith('airport-'));
  const isLocal = type === 'local package' || type === 'hourly' || canonicalTrip === 'local-hourly' || canonicalTrip === 'local-package';
  const isEvent = canonicalTrip === 'event' || state.rentalModel === 'wedding';
  const isTour = canonicalTrip === 'tour' || state.rentalModel === 'tourPackage';
  const isCorporate = state.rentalModel === 'corporate' || ['corporate-daily', 'monthly-billing', 'employee-shuttle'].includes(canonicalTrip || '');
  const isStaffRoute = canonicalTrip === 'staff-route' || (state.rentalModel === 'busStaff' && canonicalTrip !== 'tour');
  const cls = state.assetClass;
  const isBus = cls === 'bus';
  const isTruck = cls === 'truck';
  const isTempo = cls === 'tempo';
  const isSite = ['jcb', 'crane', 'equipment'].includes(cls);
  const isTrailer = cls === 'trailer';
  const hasStops = isBus || isTruck || isTempo;
  const { activeBranchId } = useBranchStore();
  const { data: sites = [] } = useQuery({
    queryKey: ['project-sites', activeBranchId],
    queryFn: () =>
      api<any[]>(
        `/project-sites?active=true${activeBranchId && activeBranchId !== 'all' ? `&branchId=${encodeURIComponent(activeBranchId)}` : ''}`,
      ),
    enabled: isSite,
  });

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-rental-model" className="field-label">Rental model</label>
          <Select
            id="bw-rental-model"
            value={state.rentalModel}
            onChange={(v) => {
              const offering = enabledOfferings.find((entry) => entry.rentalModel === v);
              const firstTrip = offering?.tripTypes[0] ?? '';
              const vehicleOk = !offering || offering.assetClasses.some((code) => code === cls);
              const nextClass = offering && !vehicleOk ? offering.assetClasses[0] || cls : cls;
              patch({
                rentalModel: v,
                tripType: firstTrip,
                bookingType: firstTrip ? bookingTypeForTripType(firstTrip) : state.bookingType,
                ...(offering && !vehicleOk
                  ? {
                      assetClass: nextClass,
                      vehicleCategory: defaultCategoryForAssetClass(nextClass),
                      vehicleId: '',
                      packageId: '',
                      rateCardId: '',
                      rateUnit: '',
                      units: '',
                    }
                  : {}),
              });
            }}
            options={enabledOfferings.map((entry) => ({ value: entry.rentalModel, label: entry.label }))}
            placeholder="All enabled services"
          />
          <p className="mt-1 text-xs text-ink-mute">
            Only services enabled in Settings → Services &amp; pricing can be booked.
          </p>
        </div>
        <div>
          <label htmlFor="bw-trip-type" className="field-label">Trip type</label>
          <Select
            id="bw-trip-type"
            value={state.tripType}
            onChange={(v) => patch({ tripType: v, bookingType: v ? bookingTypeForTripType(v) : state.bookingType })}
            options={tripTypeOptions}
            placeholder={state.rentalModel ? 'Choose trip type' : 'Any offered trip type'}
            disabled={!enabledOfferings.length}
          />
          <p className="mt-1 text-xs text-ink-mute">
            Trip types follow the selected service catalogue.
          </p>
        </div>
      </div>
      {(state.rentalModel === 'monthlySubscription' || canonicalTrip === 'monthly') && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-3.5 py-2.5 text-xs text-brand-800">
          Monthly subscriptions are fulfilled by CaaS plans.{' '}
          <Link to="/admin/subscriptions/plans" className="font-semibold underline">
            Manage subscription plans
          </Link>{' '}
          — use this booking only for one-off trips.
        </div>
      )}
      <div>
        <label htmlFor="bw-class" className="field-label">Asset class</label>
        <Select
          id="bw-class"
          value={cls}
          onChange={(v) =>
            patch({
              assetClass: v,
              vehicleCategory: defaultCategoryForAssetClass(v),
              vehicleId: '',
              packageId: '',
              rateCardId: '',
              rateUnit: '',
              units: '',
            })
          }
          options={ASSET_CLASS_SELECT_OPTIONS}
        />
        <p className="mt-1 text-xs text-ink-mute">
          Drives the booking template, compliance checks, required documents and rate cards.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-pickup" className="field-label">Pickup *</label>
          <Input
            id="bw-pickup"
            value={state.pickup}
            onChange={(e) => patch({ pickup: e.target.value })}
            placeholder="Hyderabad Airport"
          />
        </div>
        <div>
          <label htmlFor="bw-drop" className="field-label">Drop{isLocal ? ' (optional for local)' : ' *'}</label>
          <Input
            id="bw-drop"
            value={state.drop}
            onChange={(e) => patch({ drop: e.target.value })}
            placeholder={isLocal ? 'Within city' : 'Vijayawada'}
          />
        </div>
        <div className={needsEnd || isAirport ? undefined : 'sm:col-span-2'}>
          <span className="field-label">{needsEnd && !needsReturn ? 'Start date & time' : 'Pickup date & time'}</span>
          <DateTimePicker id="bw-when" value={state.scheduledAt} onChange={(v) => patch({ scheduledAt: v })} />
        </div>
        {needsEnd && (
          <div>
            <span className="field-label">{needsReturn ? 'Return date & time *' : 'End date & time *'}</span>
            <DateTimePicker id="bw-return" value={state.returnAt} onChange={(v) => patch({ returnAt: v })} />
          </div>
        )}
        {isAirport && (
          <div>
            <label htmlFor="bw-flight" className="field-label">Flight number</label>
            <Input
              id="bw-flight"
              value={state.flightNumber}
              onChange={(e) => patch({ flightNumber: e.target.value })}
              placeholder="AI-202"
            />
          </div>
        )}
        {isBus && (
          <div>
            <label htmlFor="bw-passengers" className="field-label">Passengers *</label>
            <Input
              id="bw-passengers"
              type="number"
              min={1}
              value={state.passengers}
              onChange={(e) => patch({ passengers: e.target.value })}
              placeholder="e.g. 42"
            />
          </div>
        )}
        {isTempo && (
          <div>
            <label htmlFor="bw-passengers" className="field-label">Passengers (optional)</label>
            <Input
              id="bw-passengers"
              type="number"
              min={1}
              value={state.passengers}
              onChange={(e) => patch({ passengers: e.target.value })}
              placeholder="e.g. 12"
            />
          </div>
        )}
        {isTrailer && (
          <div>
            <label htmlFor="bw-container" className="field-label">Container / consignment no.</label>
            <Input
              id="bw-container"
              value={state.containerNumber}
              onChange={(e) => patch({ containerNumber: e.target.value })}
              placeholder="e.g. MSKU1234567"
            />
          </div>
        )}
        {isLocal && (
          <p className="rounded-md bg-brand-50 p-3 text-sm text-brand-700 sm:col-span-2">
            Local {type === 'hourly' ? 'hourly' : 'package'} ride — set hours in the next step; billing follows the chosen plan or rate card.
          </p>
        )}
        {isEvent && (
          <>
            <div>
              <label htmlFor="bw-venue" className="field-label">Event venue</label>
              <Input id="bw-venue" value={state.eventVenue} onChange={(e) => patch({ eventVenue: e.target.value })} placeholder="Venue / function hall" />
            </div>
            <div>
              <label htmlFor="bw-guests" className="field-label">Guest count</label>
              <Input id="bw-guests" type="number" min={1} value={state.guestCount} onChange={(e) => patch({ guestCount: e.target.value })} placeholder="e.g. 120" />
            </div>
          </>
        )}
        {isTour && (
          <>
            <div className="sm:col-span-2">
              <label htmlFor="bw-itinerary" className="field-label">Tour itinerary summary</label>
              <Textarea id="bw-itinerary" rows={3} value={state.itinerary} onChange={(e) => patch({ itinerary: e.target.value })} placeholder="Optional summary — leave blank to auto-generate from the day-by-day builder below" />
            </div>
            <div className="sm:col-span-2 rounded-xl border border-line p-3" data-testid="itinerary-builder">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="field-label mb-0">Day-by-day itinerary</span>
                  <p className="mt-0.5 text-xs text-ink-mute">
                    Add each tour day with its title and details. Days are numbered automatically.
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="itinerary-add-day"
                  onClick={() =>
                    patch({
                      itineraryDays: [
                        ...(state.itineraryDays ?? []),
                        { title: '', description: '' },
                      ],
                    })
                  }
                  className="min-h-9 rounded-md border border-line px-3 text-xs font-semibold text-brand-700 hover:border-brand-400 hover:bg-brand-50"
                >
                  + Add day
                </button>
              </div>
              {(state.itineraryDays ?? []).length === 0 ? (
                <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-ink-mute">
                  No itinerary days yet. Add a day to build the tour plan shown on the booking and contract.
                </p>
              ) : (
                <div className="mt-3 space-y-3">
                  {(state.itineraryDays ?? []).map((day, index) => (
                    <div
                      key={index}
                      data-testid={`itinerary-day-${index}`}
                      className="rounded-lg border border-line bg-surface p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wide text-brand-700">
                          Day {index + 1}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove day ${index + 1}`}
                          onClick={() =>
                            patch({
                              itineraryDays: (state.itineraryDays ?? []).filter((_, i) => i !== index),
                            })
                          }
                          className="text-xs font-semibold text-danger hover:underline"
                        >
                          Remove day
                        </button>
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label htmlFor={`bw-itinerary-day-${index}-title`} className="field-label">
                            Day {index + 1} title
                          </label>
                          <Input
                            id={`bw-itinerary-day-${index}-title`}
                            value={day.title}
                            onChange={(e) =>
                              patch({
                                itineraryDays: (state.itineraryDays ?? []).map((item, i) =>
                                  i === index ? { ...item, title: e.target.value } : item,
                                ),
                              })
                            }
                            placeholder="e.g. Hyderabad city tour"
                          />
                        </div>
                        <div>
                          <label htmlFor={`bw-itinerary-day-${index}-description`} className="field-label">
                            Day {index + 1} details
                          </label>
                          <Input
                            id={`bw-itinerary-day-${index}-description`}
                            value={day.description}
                            onChange={(e) =>
                              patch({
                                itineraryDays: (state.itineraryDays ?? []).map((item, i) =>
                                  i === index ? { ...item, description: e.target.value } : item,
                                ),
                              })
                            }
                            placeholder="Activities, meals, stay..."
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        {isCorporate && (
          <>
            <div>
              <label htmlFor="bw-po" className="field-label">PO number</label>
              <Input id="bw-po" value={state.poNumber} onChange={(e) => patch({ poNumber: e.target.value })} placeholder="Company PO / billing reference" />
            </div>
            <div>
              <label htmlFor="bw-cc" className="field-label">Cost centre</label>
              <Input id="bw-cc" value={state.costCentre} onChange={(e) => patch({ costCentre: e.target.value })} placeholder="Department / cost centre" />
            </div>
          </>
        )}
        {isStaffRoute && (
          <div className="sm:col-span-2">
            <label htmlFor="bw-route-name" className="field-label">Route / shift name</label>
            <Input id="bw-route-name" value={state.routeName} onChange={(e) => patch({ routeName: e.target.value })} placeholder="e.g. Miyapur – Hitech City morning shift" />
          </div>
        )}
        <div className="sm:col-span-2">
          <label htmlFor="bw-notes" className="field-label">Trip notes</label>
          <Input
            id="bw-notes"
            value={state.notes}
            onChange={(e) => patch({ notes: e.target.value })}
            placeholder="Landmarks, passengers, preferences…"
          />
        </div>
      </div>

      {isBus && (
        <div className="space-y-3 rounded-xl border border-line bg-[#f7f9f8] p-3">
          <div>
            <label htmlFor="bw-manifest" className="field-label">
              Passenger manifest * <span className="font-normal text-ink-mute">(one passenger per line: Name, Phone)</span>
            </label>
            <Textarea
              id="bw-manifest"
              rows={4}
              value={state.manifestText}
              onChange={(e) => patch({ manifestText: e.target.value })}
              placeholder={"Ravi Kumar, 9876543210\nAnita Rao, 9876501234"}
            />
            {state.manifestText.trim() && (
              <p className="mt-1 text-xs text-ink-mute">
                {state.manifestText.split(/\r?\n/).filter((l) => l.trim()).length} passenger(s) listed
              </p>
            )}
          </div>
          <div>
            <label htmlFor="bw-stops" className="field-label">
              Route stops <span className="font-normal text-ink-mute">(optional, one per line)</span>
            </label>
            <Textarea
              id="bw-stops"
              rows={3}
              value={state.stopsText}
              onChange={(e) => patch({ stopsText: e.target.value })}
              placeholder={"Miyapur\nKukatpally\nSecunderabad"}
            />
          </div>
        </div>
      )}

      {isTruck && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-[#f7f9f8] p-3 sm:grid-cols-2">
          <div>
            <label htmlFor="bw-consignor" className="field-label">Consignor *</label>
            <Input
              id="bw-consignor"
              value={state.consignor}
              onChange={(e) => patch({ consignor: e.target.value })}
              placeholder="Shipper / factory"
            />
          </div>
          <div>
            <label htmlFor="bw-consignee" className="field-label">Consignee *</label>
            <Input
              id="bw-consignee"
              value={state.consignee}
              onChange={(e) => patch({ consignee: e.target.value })}
              placeholder="Receiver / warehouse"
            />
          </div>
          <div>
            <label htmlFor="bw-loadtype" className="field-label">Load type *</label>
            <Input
              id="bw-loadtype"
              value={state.loadType}
              onChange={(e) => patch({ loadType: e.target.value })}
              placeholder="e.g. FMCG cartons, steel coils"
            />
          </div>
          <div>
            <label htmlFor="bw-tonnage" className="field-label">Tonnage</label>
            <Input
              id="bw-tonnage"
              type="number"
              min={0}
              value={state.tonnage}
              onChange={(e) => patch({ tonnage: e.target.value })}
              placeholder="e.g. 9"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="bw-stops" className="field-label">
              Route stops <span className="font-normal text-ink-mute">(optional, one per line)</span>
            </label>
            <Textarea
              id="bw-stops"
              rows={2}
              value={state.stopsText}
              onChange={(e) => patch({ stopsText: e.target.value })}
              placeholder={"Loading point\nCheckpost\nUnloading point"}
            />
          </div>
        </div>
      )}

      {isTempo && hasStops && (
        <div>
          <label htmlFor="bw-stops" className="field-label">
            Route stops <span className="font-normal text-ink-mute">(optional, one per line)</span>
          </label>
          <Textarea
            id="bw-stops"
            rows={2}
            value={state.stopsText}
            onChange={(e) => patch({ stopsText: e.target.value })}
            placeholder={"Stop 1\nStop 2"}
          />
        </div>
      )}

      {isSite && (
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-line bg-[#f7f9f8] p-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="bw-site-id" className="field-label">Registered project site</label>
            <Select
              id="bw-site-id"
              value={state.projectSiteId}
              onChange={(v) => {
                const picked = (sites as any[]).find((s) => String(s._id) === v);
                patch({
                  projectSiteId: v,
                  ...(picked ? { siteName: picked.name, siteAddress: picked.address ?? '' } : {}),
                });
              }}
              options={[
                { value: '', label: '— Use a free-text site below —' },
                ...(sites as any[]).map((s) => ({ value: String(s._id), label: s.name })),
              ]}
            />
            <p className="mt-1 text-xs text-ink-mute">
              Register project sites under Fleet → Project Sites for repeat deployments and reporting.
            </p>
          </div>
          <div>
            <label htmlFor="bw-site" className="field-label">Project site *</label>
            <Input
              id="bw-site"
              value={state.siteName}
              onChange={(e) => patch({ siteName: e.target.value })}
              placeholder="Site / project name"
            />
          </div>
          <div>
            <label htmlFor="bw-site-address" className="field-label">Site address</label>
            <Input
              id="bw-site-address"
              value={state.siteAddress}
              onChange={(e) => patch({ siteAddress: e.target.value })}
              placeholder="Plot / village / city"
            />
          </div>
          <p className="text-xs text-ink-mute sm:col-span-2">
            Equipment and crane bookings are dispatched to this site; compliance, operator certification and
            mobilisation charges apply.
          </p>
        </div>
      )}
    </div>
  );
}
