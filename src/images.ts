// Every image on the site comes from here, so it can be changed in one place.
// All photos are from Unsplash (free under the Unsplash License, hotlinking
// images.unsplash.com is allowed and encouraged by Unsplash).

export const PHOTO = {
  parliamentHemicycle: '1529107386315-e1a2ed48a620',
  parliamentChamber: '1555848962-6e79363ec58f',
  worldMap: '1524661135-423995f22d0b',
  earthFromSpace: '1446776811953-b23d57bd21aa',
  earthAtNight: '1451187580459-43490279c0fa',
  globeInHand: '1589519160732-57fc498494f8',
  conferenceHall: '1524178232363-1fb2b075b655',
  keynoteTalk: '1556761175-5973dc0f32e7',
  microphone: '1475721027785-f74eccf877e2',
  classicLibrary: '1505664194779-8beaceb93744',
  archivePhotos: '1461360370896-922624d12aa1',
  cargoPort: '1494412574643-ff11b0a5c1c3',
  silkRoadDesert: '1547234935-80c7145ec969',
  mountainLake: '1501785888041-af3ef285b470',
  artificialIntelligence: '1677442136019-21780ecad995',
  newspaperStack: '1523995462485-3d171b5c8fa9',
  newspapers: '1504711434969-e33886168f5c',
  typewriterNews: '1585829365295-ab7cd400c167',
  researchTeam: '1552664730-d307ca884978',
  justice: '1589829545856-d10d557cf95f',
} as const;

/** Build a sized, compressed Unsplash URL (WebP/AVIF where the browser supports it). */
export const unsplash = (id: string, width = 1200, height?: number) =>
  `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&q=80&w=${width}${height ? `&h=${height}` : ''}`;

const CATEGORY_PHOTO: Record<string, string> = {
  uzbekistan: PHOTO.parliamentChamber,
  global: PHOTO.earthFromSpace,
  speech: PHOTO.microphone,
  historical: PHOTO.archivePhotos,
  opinion: PHOTO.typewriterNews,
};

/** Default picture for an article category. */
export const categoryImage = (category: string | undefined, width = 1200) =>
  unsplash((category && CATEGORY_PHOTO[category]) || PHOTO.newspapers, width);

/** Used when an image fails to load. */
export const fallbackImage = (width = 1200) => unsplash(PHOTO.newspapers, width);

/**
 * Photos the site used before the redesign. Articles saved in the database
 * still point at them, so they are swapped for the new set when displayed.
 */
const LEGACY_PHOTO: Record<string, string> = {
  '1541872703-74c5e44368f9': PHOTO.globeInHand,
  '1454165804606-c3d57bc86b40': PHOTO.worldMap,
  '1517486808906-6ca8b3f04846': PHOTO.microphone,
  '1470071459604-3b5ec3a7fe05': PHOTO.mountainLake,
  '1526374965328-7f61d4dc18c5': PHOTO.artificialIntelligence,
  '1495020689067-958852a7765e': PHOTO.newspapers,
  '1522202176988-66273c2fd55f': PHOTO.researchTeam,
};

/** The URL to show for an article: its own picture (sized), or its category default. */
export const articleImage = (
  item: { image_url?: string; category?: string },
  width = 1200,
) => {
  const url = item.image_url?.trim();
  if (!url) return categoryImage(item.category, width);
  const match = url.match(/images\.unsplash\.com\/photo-([0-9]+-[0-9a-f]+)/);
  if (match) return unsplash(LEGACY_PHOTO[match[1]] || match[1], width);
  return url;
};

/** onError handler: swap a broken image for the fallback once (no loops). */
export const imgFallback = (width = 1200) => (e: { currentTarget: HTMLImageElement }) => {
  const img = e.currentTarget;
  if (img.dataset.fallback) return;
  img.dataset.fallback = '1';
  img.src = fallbackImage(width);
};
