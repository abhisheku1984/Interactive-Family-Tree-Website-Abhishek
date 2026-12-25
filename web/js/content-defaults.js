/**
 * The words the site shows, in one place.
 *
 * Every editable string lives here with its built-in default, and this file is
 * imported by both sides: the browser uses the defaults as a fallback when the
 * content cannot be fetched, and the server uses them to validate and to build
 * the editor. One list, so the admin screen can never offer a field the site
 * does not read, and the site can never read a key the editor cannot set.
 *
 * How the pieces fit:
 *   - the values themselves live in Supabase (`site_content`), so a deploy
 *     cannot reset them;
 *   - an empty value means "use the default", which is how a field is restored;
 *   - `{family}` in a value is replaced with the site's name.
 *
 * `label` is what the administrator sees; `help` explains when the text appears.
 */

/** Where a placeholder may appear in a value. */
export const PLACEHOLDER = '{family}';

export const CONTENT_GROUPS = Object.freeze([
  {
    id: 'site',
    title: 'The site itself',
    blurb: 'The name in the header, in the browser tab, and in link previews.',
    fields: [
      { key: 'site.name', label: 'Site name', help: 'Leave empty to use the name set on the server (SITE_NAME).', maxLength: 80 },
      { key: 'site.familyName', label: 'Family and place', help: 'A short second line, e.g. “Pasarma, Gopalganj, Bihar”.', maxLength: 120 },
    ],
  },
  {
    id: 'ticker',
    title: 'The scrolling notice',
    blurb: 'Always shown at the top of every page, in both languages, and it cannot be closed.',
    fields: [
      { key: 'ticker.en', label: 'Notice — English', help: 'Keep it short; it scrolls.', multiline: true, maxLength: 600 },
      { key: 'ticker.hi', label: 'Notice — Hindi', help: 'The same sentence in Hindi.', multiline: true, maxLength: 600 },
    ],
  },
  {
    id: 'gallery',
    title: 'Gallery (the front page)',
    blurb: 'The first thing a visitor sees.',
    fields: [
      { key: 'gallery.eyebrow', label: 'Small heading above the title', maxLength: 60 },
      { key: 'gallery.title', label: 'Page title', help: `Write ${PLACEHOLDER} where the site name should appear.`, maxLength: 120 },
      { key: 'gallery.lede', label: 'Sentence under the title', help: 'Shown while the album has no photographs; once there are pictures, the count is shown instead.', multiline: true, maxLength: 400 },
    ],
  },
  {
    id: 'tree',
    title: 'Family tree',
    blurb: 'The page that draws the generations.',
    fields: [
      { key: 'tree.eyebrow', label: 'Small heading above the title', maxLength: 60 },
      { key: 'tree.title', label: 'Page title', maxLength: 120 },
      { key: 'tree.hint', label: 'Hint under the title', help: 'Tells people how to move around the tree.', multiline: true, maxLength: 400 },
    ],
  },
  {
    id: 'members',
    title: 'Members',
    blurb: 'The directory of everyone in the archive.',
    fields: [
      { key: 'members.eyebrow', label: 'Small heading above the title', maxLength: 60 },
      { key: 'members.title', label: 'Page title', maxLength: 120 },
      { key: 'members.description', label: 'Sentence under the title', multiline: true, maxLength: 400 },
    ],
  },
  {
    id: 'history',
    title: 'History',
    blurb: 'The stories page.',
    fields: [
      { key: 'history.eyebrow', label: 'Small heading above the title', maxLength: 60 },
      { key: 'history.title', label: 'Page title', maxLength: 120 },
      { key: 'history.description', label: 'Sentence under the title', multiline: true, maxLength: 400 },
    ],
  },
  {
    id: 'update',
    title: 'Update info',
    blurb: 'The page relatives use to correct or add details.',
    fields: [
      { key: 'update.eyebrow', label: 'Small heading above the title', maxLength: 60 },
      { key: 'update.title', label: 'Page title', maxLength: 120 },
      { key: 'update.note', label: 'Note beside the family-code box', multiline: true, maxLength: 400 },
    ],
  },
]);

/** key -> default text. Built once, from the groups, so the two cannot drift. */
export const CONTENT_DEFAULTS = Object.freeze({
  'site.name': '',
  'site.familyName': '',
  'ticker.en': "This website exists only to preserve information about our family members. Please share correct and complete details — accurate records help the coming generations know every member of our family and keep us all united.",
  'ticker.hi': "यह वेबसाइट केवल हमारे परिवार के सदस्यों की जानकारी सुरक्षित रखने के लिए है। कृपया सही और पूरी जानकारी दें — सही जानकारी से आने वाली पीढ़ियाँ परिवार के हर सदस्य को जान सकेंगी और हम सब जुड़े रहेंगे।",
  'gallery.eyebrow': 'From the family album',
  'gallery.title': 'The {family} in pictures',
  'gallery.lede':
    'Photographs and video of the family — the house, the village, the weddings, the faces behind the names in the tree.',
  'tree.eyebrow': 'Generations',
  'tree.title': 'Family tree',
  'tree.hint':
    'Drag to pan, scroll to zoom, and use the search box to find someone. Dashed cards are ancestors whose names were never recorded.',
  'members.eyebrow': 'Directory',
  'members.title': 'Family members',
  'members.description': 'Search by name, village, profession or branch. Private records are hidden from visitors.',
  'history.eyebrow': 'Archive',
  'history.title': 'Family history',
  'history.description':
    'The stories behind the names — migrations, trades, turning points and the small details that rarely make it into a family tree.',
  'update.eyebrow': 'Contribute',
  'update.title': 'Update family information',
  'update.note': 'Each family has one shared access code. It keeps the archive editable by relatives while keeping strangers out.',
});

/** Every key the site reads, in editor order. */
export const CONTENT_KEYS = Object.freeze(CONTENT_GROUPS.flatMap((group) => group.fields.map((field) => field.key)));
