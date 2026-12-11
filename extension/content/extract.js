// Reads the LinkedIn profile you are looking at. It only reads the page you opened,
// only when you click Analyze. Nothing is crawled in the background.
//
// LinkedIn changes its HTML often, so this uses a few stable anchors (h1, section ids
// like "experience") and falls back to the visible text of the page.

(() => {
  const O = (window.__outreach = window.__outreach || {});

  const NOISE_LINES = new Set([
    'show all', 'see more', '…see more', '...see more', 'see less', 'show more', 'show less',
    'endorse', 'follow', 'following', 'message', 'more', 'connect', 'pending', 'like', 'comment',
    'repost', 'send', 'save', 'report', 'contact info', 'show credential', 'show project',
    'visit my website', 'view my portfolio', 'edit', 'add section', 'enhance profile',
  ]);

  const SKIP_SECTION_TITLES = /people you may know|people also viewed|more profiles for you|you might like|who your viewers also viewed|people similar|promoted|^ad$|pages for you|explore premium|interests$/i;

  const SECTION_TITLES = {
    about: 'About',
    featured: 'Featured',
    experience: 'Experience',
    education: 'Education',
    content_collections: 'Recent activity',
    activity: 'Recent activity',
    projects: 'Projects',
    licenses_and_certifications: 'Licenses & certifications',
    certifications: 'Licenses & certifications',
    honors_and_awards: 'Honors & awards',
    volunteering_experience: 'Volunteering',
    publications: 'Publications',
    skills: 'Skills',
    recommendations: 'Recommendations',
    courses: 'Courses',
    organizations: 'Organizations',
    languages: 'Languages',
    test_scores: 'Test scores',
  };

  function cleanText(text) {
    const out = [];
    let prev = '';
    for (const raw of String(text || '').split('\n')) {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!line) continue;
      if (line === prev) continue; // LinkedIn repeats text for screen readers
      const lower = line.toLowerCase();
      if (NOISE_LINES.has(lower)) continue;
      if (/^show all \d+/i.test(line)) continue;
      if (/^\d+ (endorsements?|comments?|reposts?)$/i.test(line)) continue;
      out.push(line);
      prev = line;
    }
    return out.join('\n');
  }

  function visibleText(el) {
    return el ? cleanText(el.innerText || el.textContent || '') : '';
  }

  /** Canonical profile URL: https://www.linkedin.com/in/<slug>/ */
  O.profileUrl = function profileUrl(href = location.href) {
    const m = String(href).match(/linkedin\.com\/in\/([^/?#]+)/i);
    return m ? `https://www.linkedin.com/in/${m[1]}/` : null;
  };

  O.isProfilePage = function isProfilePage() {
    return /^\/in\/[^/]+/.test(location.pathname);
  };

  function findDegree(text) {
    const m = String(text || '').match(/(?:^|[\s·•])(1st|2nd|3rd\+?)(?:\s|$|\s*degree)/m);
    if (!m) return null;
    return m[1].startsWith('3rd') ? '3rd' : m[1];
  }

  function topCardInfo(main) {
    const h1 = main.querySelector('h1');
    const card = (h1 && (h1.closest('section') || h1.parentElement && h1.parentElement.parentElement)) || null;
    const name = h1 ? h1.innerText.replace(/\s+/g, ' ').trim() : document.title.split('|')[0].trim();
    const cardText = visibleText(card);

    let headline = '';
    const headlineEl = card && card.querySelector('.text-body-medium');
    if (headlineEl) headline = headlineEl.innerText.trim();

    let location = '';
    const locEl = card && card.querySelector('.text-body-small.inline.t-black--light.break-words, [class*="location"]');
    if (locEl) location = locEl.innerText.trim();

    // Fallback: the lines right after the name.
    if (!headline && cardText) {
      const lines = cardText.split('\n');
      const i = lines.findIndex((l) => l === name);
      const rest = lines.slice(i + 1).filter((l) => !/^(·\s*)?(1st|2nd|3rd\+?)( degree connection)?$/i.test(l) && !/^(he|she|they)\/(him|her|them)$/i.test(l));
      headline = rest[0] || '';
    }

    const degreeEl = card && card.querySelector('.dist-value, [class*="distance-badge"]');
    const degree = findDegree(degreeEl ? degreeEl.innerText : '') || findDegree(cardText);

    return { name, headline, location, degree, topCard: cardText.slice(0, 1500) };
  }

  function sectionsOf(main) {
    const results = [];
    const seen = new Set();
    for (const section of main.querySelectorAll('section')) {
      if (section.querySelector('h1')) continue; // top card
      const anchor = section.querySelector('div[id].pv-profile-card__anchor, div[id]');
      const id = anchor && anchor.id && SECTION_TITLES[anchor.id] ? anchor.id : '';
      const h2 = section.querySelector('h2');
      const heading = h2 ? cleanText(h2.innerText).split('\n')[0] : '';
      const title = SECTION_TITLES[id] || heading;
      if (!title || SKIP_SECTION_TITLES.test(title)) continue;
      let text = visibleText(section);
      if (heading && text.startsWith(heading)) text = text.slice(heading.length).trim();
      if (!text || text.length < 3) continue;
      const key = `${title}:${text.slice(0, 80)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      results.push({ id: id || heading.toLowerCase().replace(/\W+/g, '_'), title, text });
    }
    return results;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Scroll down once so lazily loaded sections (Experience, Activity...) render, then scroll back. */
  async function loadLazySections() {
    const startY = window.scrollY;
    const step = Math.max(400, window.innerHeight * 0.9);
    for (let i = 0; i < 12; i++) {
      window.scrollBy(0, step);
      await sleep(120);
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 10) break;
    }
    await sleep(300);
    window.scrollTo(0, startY);
  }

  O.quickInfo = function quickInfo() {
    const main = document.querySelector('main') || document.body;
    const info = topCardInfo(main);
    return { url: O.profileUrl(), name: info.name, headline: info.headline, degree: info.degree };
  };

  O.extractProfile = async function extractProfile({ scroll = true } = {}) {
    let main = document.querySelector('main') || document.body;
    if (scroll && sectionsOf(main).length < 4) {
      await loadLazySections();
      main = document.querySelector('main') || document.body;
    }
    const info = topCardInfo(main);
    const sections = sectionsOf(main);
    return {
      url: O.profileUrl(),
      name: info.name,
      headline: info.headline,
      location: info.location,
      degree: info.degree,
      connected: info.degree === '1st',
      topCard: info.topCard,
      sections,
      fullText: sections.length ? '' : visibleText(main).slice(0, 15000),
      extractedAt: new Date().toISOString(),
    };
  };
})();
