// Default settings. Everything here can be changed on the extension's Settings page.
// Your resume text is NOT stored in this file: paste it on the Settings page, where it stays
// in Brave's local storage on your PC.

export const NATIVE_HOST = 'com.aaryan.linkedin_outreach';

export const GERMANY_TARGETS = `Germany (public, no or low tuition):
- Saarland University (MSc Cybersecurity) + CISPA Helmholtz Center (top priority)
- TU Darmstadt (MSc Computer Science, security focus)
- Ruhr University Bochum (strong in technical security, cryptography, malware)
- RWTH Aachen (MSc Computer Science, security electives)
- University of Bonn (MSc Cyber Security, English-taught)
- KIT Karlsruhe (security research, ~EUR 1,500/semester for non-EU)
- TU Munich (stretch, charges non-EU tuition)
Rest of Europe (public):
- TU Graz, TU Wien (Austria)
- University of Padova, Sapienza Rome (Italy)
- TalTech / University of Tartu (Estonia)
- ETH Zurich / EPFL (Switzerland, very competitive)
India (government only):
- NFSU Gandhinagar, RRU Gandhinagar, IIT Kanpur (C3iHub), NITs with cyber security programs`;

export const DEFAULT_SETTINGS = {
  me: {
    fullName: 'Aaryan Soni',
    firstName: 'Aaryan',
    headline: 'Final-year BCA student at CHARUSAT University, focused on cybersecurity',
    education: 'BCA, CHARUSAT University (2024-2027)',
    location: 'Gujarat, India',
    background: '',
    portfolio: 'https://aaryansoni.vercel.app',
    github: 'https://github.com/Aaryan1809',
  },
  goal: {
    mode: 'internship', // internship | germany | general
    internship: {
      field: 'Cybersecurity internship, open to any security role (the company decides the best fit)',
      locations: 'Gujarat preferred, or remote anywhere in India',
      notes: 'Paid internship preferred, but do not ask about or negotiate pay in a first message.',
    },
    germany: {
      intake: 'Winter 2027, Summer 2028 or Winter 2028 (still deciding)',
      targets: GERMANY_TARGETS,
    },
    general: {
      notes: 'Build genuine professional connections in cybersecurity.',
    },
  },
  writing: {
    selfMention: 'minimal', // minimal | relevant
    signature: 'Best regards,\nAaryan Soni\nBCA, CHARUSAT University\naaryansoni.vercel.app | github.com/Aaryan1809',
    noteSignature: 'Best regards,\nAaryan Soni',
    noteCharLimit: 200, // LinkedIn free accounts: 200. Premium: 300.
    extraStyle: '',
  },
  engine: {
    model: 'sonnet', // sonnet | opus | haiku | default
    timeoutSec: 180,
  },
};

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Deep-merge saved settings over the defaults, so new options get default values. */
export function mergeSettings(saved, defaults = DEFAULT_SETTINGS) {
  const out = {};
  for (const key of Object.keys(defaults)) {
    const d = defaults[key];
    const s = saved ? saved[key] : undefined;
    if (isPlainObject(d)) out[key] = mergeSettings(isPlainObject(s) ? s : {}, d);
    else out[key] = s === undefined || s === null ? d : s;
  }
  return out;
}
