/**
 * Photos des pages Ressources, choisies une fois pour toutes. ESA/Hubble, ESO
 * et NOIRLab les publient sous licence CC BY 4.0 : usage libre, même sur un
 * site payant, à condition d'afficher le crédit et le lien.
 */
export interface ResourcePicture {
  src: string;
  /** Page officielle, avec la licence. */
  page: string;
  credit: string;
}

export const RESOURCE_PICTURES = {
  telescope: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/747A8853-CC.jpg",
    page: "https://noirlab.edu/public/images/747A8853-CC/",
    credit: "B. Foott/KPNO/NOIRLab/NSF/AURA",
  },
  monture: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/747A8531-CC-c1.jpg",
    page: "https://noirlab.edu/public/images/747A8531-CC-c1/",
    credit: "KPNO/NOIRLab/NSF/AURA/B. Foott",
  },
  jumelles: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/1H4A3976-CC.jpg",
    page: "https://noirlab.edu/public/images/1H4A3976-CC/",
    credit: "B. Foott/KPNO/NOIRLab/NSF/AURA",
  },
  photographe: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/_V7A5941-CC.jpg",
    page: "https://noirlab.edu/public/images/_V7A5941-CC/",
    credit: "International Gemini Observatory/NOIRLab/NSF/AURA/J. Pollard",
  },
  rencontre: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noirlab2604b.jpg",
    page: "https://noirlab.edu/public/images/noirlab2604b/",
    credit: "International Gemini Observatory/NOIRLab/NSF/AURA/J.Pollard",
  },
  pollution: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/DSC-8452-CC.jpg",
    page: "https://noirlab.edu/public/images/DSC-8452-CC/",
    credit: "NOIRLab/NSF/AURA",
  },
  files: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noirlab2512ae.jpg",
    page: "https://noirlab.edu/public/images/noirlab2512ae/",
    credit: "DESI Collaboration/DOE/KPNO/NOIRLab/NSF/AURA/L. Tyas",
  },
  meteores: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/iotw2514a.jpg",
    page: "https://noirlab.edu/public/images/iotw2514a/",
    credit: "KPNO/NOIRLab/NSF/AURA/R. Sparks",
  },
  lune: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/iotw2431a.jpg",
    page: "https://noirlab.edu/public/images/iotw2431a/",
    credit: "NSF–DOE Vera C. Rubin Observatory/NOIRLab/SLAC/AURA/H. Stockebrand",
  },
  eclipse: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/iotw2607a.jpg",
    page: "https://noirlab.edu/public/images/iotw2607a/",
    credit:
      "International Gemini Observatory/NOIRLab/NSF/AURA/M. Rodriguez (International Gemini Observatory/NSF NOIRLab)",
  },
  filtre: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noao-02300.jpg",
    page: "https://noirlab.edu/public/images/noao-02300/",
    credit: "NOIRLab/NSF/AURA",
  },
  logiciel: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noirlab-dsc-0021.jpg",
    page: "https://noirlab.edu/public/images/noirlab-dsc-0021/",
    credit: "International Gemini Observatory/NOIRLab/NSF/AURA/Manuel Paredes",
  },
  atlas: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/annee26057a.jpg",
    page: "https://noirlab.edu/public/images/annee26057a/",
    credit: "NOIRLab/NSF/AURA/Stellarium",
  },
  camera: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/rubin-rubin-camera-cleanroom-ccd-raft.jpg",
    page: "https://noirlab.edu/public/images/rubin-rubin-camera-cleanroom-ccd-raft/",
    credit: "Andy Freeberg/SLAC National Accelerator Laboratory",
  },
  "voie-lactee": {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/iotw2626a.jpg",
    page: "https://noirlab.edu/public/images/iotw2626a/",
    credit: "CTIO/NOIRLab/NSF/AURA/T. Slovinský",
  },
  andromede: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noao-m31fsqblock.jpg",
    page: "https://noirlab.edu/public/images/noao-m31fsqblock/",
    credit: "KPNO/NOIRLab/NSF/AURA/Adam Block",
  },
  pleiades: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noao-m45.jpg",
    page: "https://noirlab.edu/public/images/noao-m45/",
    credit:
      "NOIRLab/NSF/AURA/T.A. Rector (University of Alaska Anchorage), R. Cool (University of Arizona) and WIYN",
  },
  lagune: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noirlab2521b.jpg",
    page: "https://noirlab.edu/public/images/noirlab2521b/",
    credit: "NSF–DOE Vera C. Rubin Observatory/NOIRLab/SLAC/AURA",
  },
  observatoire: {
    src: "https://storage.noirlab.edu/media/archives/images/screen640/noirlab2414c.jpg",
    page: "https://noirlab.edu/public/images/noirlab2414c/",
    credit: "KPNO/NOIRLab/NSF/AURA/J. Winsky",
  },
  cheval: {
    src: "https://cdn.eso.org/images/screen640/eso0202a.jpg",
    page: "https://www.eso.org/public/images/eso0202a/",
    credit: "ESO",
  },
  orion: {
    src: "https://cdn.esahubble.org/archives/images/screen640/heic0601a.jpg",
    page: "https://esahubble.org/images/heic0601a/",
    credit:
      "NASA, ESA, M. Robberto (Space Telescope Science Institute/ESA) and the Hubble Space Telescope Orion Treasury Project Team",
  },
  lyre: {
    src: "https://cdn.esahubble.org/archives/images/screen640/heic1310a.jpg",
    page: "https://esahubble.org/images/heic1310a/",
    credit: "NASA, ESA, and C. Robert O’Dell (Vanderbilt University)",
  },
  saturne: {
    src: "https://cdn.esahubble.org/archives/images/screen640/heic1917a.jpg",
    page: "https://esahubble.org/images/heic1917a/",
    credit:
      "NASA, ESA, A. Simon (Goddard Space Flight Center), and M.H. Wong (University of California, Berkeley)",
  },
  comete: {
    src: "https://cdn.eso.org/images/screen640/mc_naught42.jpg",
    page: "https://www.eso.org/public/images/mc_naught42/",
    credit: "S. Deiries/ESO",
  },
  tourbillon: {
    src: "https://cdn.esahubble.org/archives/images/screen640/heic0506a.jpg",
    page: "https://esahubble.org/images/heic0506a/",
    credit: "NASA, ESA, S. Beckwith (STScI), and The Hubble Heritage Team (STScI/AURA)",
  },
  aigle: {
    src: "https://cdn.esahubble.org/archives/images/screen640/heic1501a.jpg",
    page: "https://esahubble.org/images/heic1501a/",
    credit: "NASA, ESA/Hubble and the Hubble Heritage Team",
  },
} satisfies Record<string, ResourcePicture>;

export type PictureName = keyof typeof RESOURCE_PICTURES;
