export const DEFAULT_LICENCE_TYPES = [
  'RAAus Pilot Certificate',
  'CASA Recreational Pilot Licence (RPL)',
  'CASA Private Pilot Licence (PPL)',
  'CASA Commercial Pilot Licence (CPL)',
  'CASA Air Transport Pilot Licence (ATPL)',
];

export const DEFAULT_ENDORSEMENT_TYPES = [
  'Passenger Carrying',
  'Flight Radio',
  'Cross Country',
  'Low Level',
  'Formation',
  'Tailwheel',
  'In-Flight Adjustable Propeller',
  'Retractable',
  'Advanced Pilot Award',
  'Nose Wheel (RAAus NW)',
  'Two-stroke (RAAus 2S)',
  'Glider Towing (RAAus GT)',
  'Hang Glider Towing (RAAus HGT)',
  'Theory Instructor (RAAus G)',
  'Waterborne Operations - Floats (RAAus WF)',
  'Waterborne Operations - Floating Hull (RAAus WH)',
  'Utility (RAAus U)',
  'CASA RPL - Controlled Aerodrome (RPCT)',
  'CASA RPL - Controlled Airspace (RPCA)',
  'CASA RPL - Flight Radio (RPFR)',
  'CASA RPL - Recreational Navigation (RPNA)',
  'CASA Design - Tailwheel Undercarriage (Aeroplane)',
  'CASA Design - Manual Propeller Pitch Control (Piston Engine Aeroplane)',
  'CASA Design - Multi-engine Centre-line Thrust (Aeroplane)',
  'CASA Design - Floatplane',
  'CASA Design - Floating Hull (Aeroplane)',
  'CASA Design - Ski Landing Gear (Aeroplane)',
  'CASA Design - Retractable Undercarriage (Aeroplane)',
  'CASA Design - Gas Turbine Engine (Aeroplane)',
  'CASA Design - Pressurisation System (Aeroplane)',
  'CASA Flight Activity - Aerobatics',
  'CASA Flight Activity - Aerobatics above 1,500 feet',
  'CASA Flight Activity - Aerobatics above 1,000 feet',
  'CASA Flight Activity - Aerobatics above 500 feet',
  'CASA Flight Activity - Aerobatics unlimited',
  'CASA Flight Activity - Formation Flying (Aeroplane)',
  'CASA Flight Activity - Formation Aerobatics',
  'CASA Flight Activity - Spinning',
  'CASA Instrument - Single-engine Aeroplane',
  'CASA Instrument - Multi-engine Aeroplane',
  'CASA Instrument - Instrument Approach Procedure - 2D',
  'CASA Instrument - Instrument Approach Procedure - 3D',
  'CASA Private Instrument - Single-engine Aeroplane',
  'CASA Private Instrument - Multi-engine Aeroplane',
  'CASA Private Instrument - Navigation NDB',
  'CASA Private Instrument - Navigation VOR/Localiser',
  'CASA Private Instrument - Navigation GNSS',
  'CASA Private Instrument - Departure - Single-engine Aircraft',
  'CASA Private Instrument - Departure - Multi-engine Aeroplane',
  'CASA Private Instrument - Standard Instrument Departure',
  'CASA Private Instrument - Standard Instrument Arrival (STAR)',
  'CASA Private Instrument - Approach - NDB',
  'CASA Private Instrument - Approach - VOR/Localiser',
  'CASA Private Instrument - Approach - DME or GNSS Arrival',
  'CASA Private Instrument - Approach - RNP APCH 2D',
  'CASA Private Instrument - Approach - RNP APCH 3D',
  'CASA Private Instrument - Approach - ILS',
  'CASA Private Instrument - Approach and Landing - Multi-engine Aeroplane',
  'CASA Private Instrument - Night',
  'CASA Night VFR - Single-engine Aeroplane',
  'CASA Night VFR - Multi-engine Aeroplane',
];

export const normaliseEndorsementType = (value: string) => value.trim().toLowerCase();

// Preserve stored keys used by course awards and aircraft requirements.
const LEGACY_RAAUS_ENDORSEMENTS = new Set([
  'passenger carrying', 'flight radio', 'cross country', 'low level',
  'formation', 'tailwheel', 'in-flight adjustable propeller', 'retractable',
  'advanced pilot award',
]);

export const endorsementDisplayName = (value: string) =>
  LEGACY_RAAUS_ENDORSEMENTS.has(normaliseEndorsementType(value))
    ? `RAAus — ${value.trim()}`
    : value;

export const uniqueEndorsementTypes = (types: string[]) => {
  const seen = new Set<string>();
  return types
    .map(type => type.trim())
    .filter(type => {
      if (!type) return false;
      const key = normaliseEndorsementType(type);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

export const uniqueLicenceTypes = uniqueEndorsementTypes;
