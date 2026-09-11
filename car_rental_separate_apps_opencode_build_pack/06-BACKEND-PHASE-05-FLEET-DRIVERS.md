# Backend Phase 05 --- Fleet, Drivers and Ride Operations

## Vehicles

Fields:

``` text
companyId
branchId
registrationNumber
make
model
variant
year
color
fuelType
transmission
seats
luggageCapacity
categoryId
featureIds
status
currentKm
notes
```

Statuses:

``` text
Available
Reserved
Assigned
On Trip
Maintenance
Inactive
Retired
```

## Vehicle Features

Admin-configurable: - AC - Bluetooth - GPS - WiFi - USB - leather - baby
seat - wheelchair accessible - custom

## Vehicle Documents

-   RC
-   insurance
-   permit
-   fitness
-   PUC
-   tax
-   other

Store expiry and file reference.

## Maintenance

Record: - type - date - KM - vendor - cost - notes - next service
date/KM

## Drivers

Fields: - companyId - branchIds - name - phone - email - photo -
license - license expiry - status - availability - rating - documents

Statuses: - Available - Assigned - On Trip - Off Duty - Leave - Inactive

## Driver Assignment

Support: - eligible driver query - branch filtering - availability
filtering - assignment - reassignment - rejection reason

## Ride

Track: - ride number - booking - driver - vehicle - scheduled pickup -
actual arrival - start/end - start/end KM - extra KM - extra hours -
waiting - toll - parking - other charges - notes

## Driver Actions

``` text
Accept
Reject
Arrived
Start
Complete
```

Optional OTP for ride start.

## Dispatch

Backend must provide data for: - unassigned - assigned - accepted -
arrived - started - in progress - completed

## Acceptance

Complete booking execution from driver assignment through ride
completion.
