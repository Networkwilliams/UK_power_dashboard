// Elexon's codes for the cables abroad, with approximate converter station
// positions placed by hand. `at` is the British end, `far` the other one.
export const INTERCONNECTORS = {
  INTFR: { name: 'IFA', country: 'France', at: [0.976, 51.104], far: [1.784, 50.903] },
  INTELEC: { name: 'ElecLink', country: 'France', at: [1.14, 51.095], far: [1.81, 50.92] },
  INTIFA2: { name: 'IFA2', country: 'France', at: [-1.2, 50.82], far: [-0.25, 49.1] },
  INTNED: { name: 'BritNed', country: 'Netherlands', at: [0.71, 51.44], far: [4.02, 51.96] },
  INTNEM: { name: 'Nemo Link', country: 'Belgium', at: [1.35, 51.31], far: [3.2, 51.3] },
  INTNSL: { name: 'North Sea Link', country: 'Norway', at: [-1.51, 55.14], far: [6.65, 59.53] },
  INTVKL: { name: 'Viking Link', country: 'Denmark', at: [-0.21, 52.93], far: [9.1, 55.5] },
  INTEW: { name: 'East-West', country: 'Ireland', at: [-3.03, 53.23], far: [-6.57, 53.47] },
  INTGRNL: { name: 'Greenlink', country: 'Ireland', at: [-4.99, 51.68], far: [-6.99, 52.28] },
  INTIRL: { name: 'Moyle', country: 'Northern Ireland', at: [-4.9, 55.07], far: [-5.77, 54.84] },
};
