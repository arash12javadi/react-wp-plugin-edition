import { group } from './types';

/** Settings → General, Uploads, SEO, Engagement and Languages (src/components/AppSettings.tsx). */
export const contentEntries = [
  ...group('general', 'Display', [
    {
      id: 'general.show-page-titles', label: 'Show titles on pages',
      summary: 'Shows each page’s title as a heading above its content on the public site. Switch it off when your pages already start with their own big heading or a hero banner.',
      steps: ['Open Settings → General.', 'Tick or untick “Show titles on pages”.', 'Press Save settings, then reload a page on the public site.'],
      tips: ['A hidden title is still in the page for screen readers and search engines, so SEO and accessibility are not harmed.', 'Pages built with the Page Builder use their own Heading widget instead and ignore this switch.'],
      keywords: ['heading', 'h1', 'page name', 'hide title', 'page header'],
    },
    {
      id: 'general.show-post-titles', label: 'Show titles on posts and in the blog feed',
      summary: 'Shows the title of each blog post on the post itself and on its card in the blog feed and archives.',
      steps: ['Open Settings → General.', 'Tick or untick “Show titles on posts and in the blog feed”.', 'Press Save settings.'],
      tips: ['Turn it off only for a design where the title is already part of an image or a custom layout.', 'Hidden titles stay readable by screen readers and search engines.'],
      keywords: ['blog', 'article', 'heading', 'hide title', 'post name'],
    },
    {
      id: 'general.show-post-dates', label: 'Show publish dates on posts and in the blog feed',
      summary: 'Shows when each post was published, on the post and in the blog feed. Turn it off for timeless content so it never looks out of date.',
      steps: ['Open Settings → General.', 'Tick or untick “Show publish dates on posts and in the blog feed”.', 'Press Save settings.'],
      keywords: ['date', 'time', 'published', 'timestamp', 'old posts', 'hide date', 'byline'],
    },
  ]),
  ...group('general', 'Content access', [
    {
      id: 'general.scope-media', label: 'Authors, Contributors and Subscribers see and manage only media they uploaded',
      summary: 'Keeps people with the lower roles out of each other’s files. They only see, edit and delete the media they uploaded themselves. Editors and above always see everything.',
      steps: ['Open Settings → General → Content access.', 'Tick the box to separate files per person, or untick it to share one library.', 'Press Save settings.'],
      tips: ['The database enforces this, not just the screen: editing or deleting someone else’s file is refused, including files stored at Cloudinary or ImageKit.', 'Posts and comments are always limited this way for every site; this switch only covers the Media Library.', 'Who may upload at all is set under Settings → Roles.'],
      keywords: ['privacy', 'permissions', 'media library', 'own files', 'other users', 'access', 'upload', 'restrict'],
    },
  ]),
  ...group('general', 'Excerpts', [
    {
      id: 'general.excerpt-length', label: 'Default excerpt length',
      summary: 'How long the automatic summary of a post is when the post has no excerpt of its own. It appears on blog cards, in archives and in search results.',
      steps: ['Open Settings → General → Excerpts.', 'Type a number (5 to 300 words, or up to 2000 characters).', 'Choose the unit in “Measured in”.', 'Press Save settings.'],
      tips: ['WordPress uses 55 words, so 55 is a familiar default.', 'Write an excerpt by hand in the post editor to override this for one post.'],
      keywords: ['summary', 'teaser', 'snippet', 'preview text', 'read more', 'blog card'],
    },
    {
      id: 'general.excerpt-unit', label: 'Measured in',
      summary: 'Whether the excerpt length counts words or characters. Characters give cards a more even height; words read more naturally.',
      steps: ['Open Settings → General → Excerpts.', 'Pick Words or Characters.', 'Adjust “Default excerpt length” to match, then press Save settings.'],
      tips: ['Character excerpts always end at the last whole word, never in the middle of one.'],
      keywords: ['words', 'characters', 'letters', 'excerpt unit', 'length unit'],
    },
  ]),
  ...group('general', 'Menu profile links', [
    {
      id: 'general.profile-url', label: 'Profile page URL',
      summary: 'Where the #profile_url# placeholder in a menu item sends signed-in visitors. Use it for a “My profile” link in your navigation menu.',
      steps: ['Open Settings → General → Menu profile links.', 'Keep the default `/profile`, or type another path. Use `{id}` for the visitor’s user id, for example `/author/{id}`.', 'Press Save settings.', 'Open Menus and add a custom link whose address is `#profile_url#`.'],
      tips: ['The default `/profile` shows the User profile page chosen under Settings → Site and works for every role.', 'The other placeholders (login, logout and so on) are listed on this screen.'],
      keywords: ['menu', 'navigation', 'my account', 'placeholder', 'user page', 'author page', 'link'],
    },
  ]),

  ...group('uploads', 'File rules', [
    {
      id: 'uploads.max-size', label: 'Maximum upload size',
      summary: 'The largest file, in kilobytes, that anyone may add to the Media Library. Larger files are refused before they are sent.',
      steps: ['Open Settings → Uploads → File rules.', 'Type a size in KB (1024 KB is 1 MB), or leave the box empty for no limit.', 'Press Save settings.'],
      tips: ['Files are checked in the browser and again by the database. Because files go straight from the browser to Cloudinary or ImageKit, these rules stop normal use but not someone calling the provider directly. For a hard limit also restrict your Cloudinary upload preset.', 'Empty means no limit.'],
      keywords: ['file size', 'mb', 'kb', 'too large', 'big files', 'limit upload', 'maximum', 'megabyte'],
    },
    {
      id: 'uploads.min-width', label: 'Minimum image width',
      summary: 'Rejects pictures narrower than this many pixels, so blurry or tiny images never reach your pages.',
      steps: ['Open Settings → Uploads → File rules.', 'Type a width in pixels, or leave empty for no minimum.', 'Press Save settings.'],
      tips: ['A width of 800 to 1200 suits most hero and blog images.'],
      keywords: ['image', 'dimension', 'pixels', 'resolution', 'small image', 'quality', 'width'],
    },
    {
      id: 'uploads.min-height', label: 'Minimum image height',
      summary: 'Rejects pictures shorter than this many pixels.',
      steps: ['Open Settings → Uploads → File rules.', 'Type a height in pixels, or leave empty for no minimum.', 'Press Save settings.'],
      keywords: ['image', 'dimension', 'pixels', 'resolution', 'small image', 'quality', 'height'],
    },
    {
      id: 'uploads.max-width', label: 'Maximum image width',
      summary: 'Rejects pictures wider than this many pixels. Useful to stop huge camera photos from slowing the site down.',
      steps: ['Open Settings → Uploads → File rules.', 'Type a width in pixels, or leave empty for no maximum.', 'Press Save settings.'],
      tips: ['4000 pixels is generous; many sites choose 2500.'],
      keywords: ['image', 'dimension', 'pixels', 'resolution', 'huge', 'oversized', 'speed', 'width'],
    },
    {
      id: 'uploads.max-height', label: 'Maximum image height',
      summary: 'Rejects pictures taller than this many pixels.',
      steps: ['Open Settings → Uploads → File rules.', 'Type a height in pixels, or leave empty for no maximum.', 'Press Save settings.'],
      keywords: ['image', 'dimension', 'pixels', 'resolution', 'huge', 'oversized', 'height'],
    },
  ]),
  ...group('uploads', 'Disk quota by role', [
    {
      id: 'uploads.quota-editor', label: 'Editor disk quota',
      summary: 'The total size, in megabytes, of everything one Editor may have uploaded. Shop Managers use this quota too.',
      steps: ['Open Settings → Uploads → Disk quota by role.', 'Type a number of MB in the Editor box. Empty is unlimited and 0 blocks uploads.', 'Press Save settings.'],
      tips: ['Administrators are unlimited unless you give them a per-user override.', 'Links to files stored elsewhere do not count.'],
      keywords: ['storage', 'space', 'limit', 'megabytes', 'mb', 'shop manager', 'role limit'],
    },
    {
      id: 'uploads.quota-author', label: 'Author disk quota',
      summary: 'The total size, in megabytes, of everything one Author may have uploaded.',
      steps: ['Open Settings → Uploads → Disk quota by role.', 'Type a number of MB in the Author box. Empty is unlimited and 0 blocks uploads.', 'Press Save settings.'],
      keywords: ['storage', 'space', 'limit', 'megabytes', 'mb', 'role limit'],
    },
    {
      id: 'uploads.quota-contributor', label: 'Contributor disk quota',
      summary: 'The total size, in megabytes, of everything one Contributor may have uploaded.',
      steps: ['Open Settings → Uploads → Disk quota by role.', 'Type a number of MB in the Contributor box. Empty is unlimited and 0 blocks uploads.', 'Press Save settings.'],
      tips: ['Contributors can only upload at all when Settings → Roles allows it.'],
      keywords: ['storage', 'space', 'limit', 'megabytes', 'mb', 'role limit'],
    },
    {
      id: 'uploads.quota-subscriber', label: 'Subscriber disk quota',
      summary: 'The total size, in megabytes, of everything one Subscriber may have uploaded, for example profile pictures.',
      steps: ['Open Settings → Uploads → Disk quota by role.', 'Type a number of MB in the Subscriber box. Empty is unlimited and 0 blocks uploads.', 'Press Save settings.'],
      tips: ['Subscribers can only upload at all when Settings → Roles allows it.'],
      keywords: ['storage', 'space', 'limit', 'megabytes', 'mb', 'role limit', 'member', 'customer'],
    },
  ]),
  ...group('uploads', 'Per-user overrides', [
    {
      id: 'uploads.quota-overrides', label: 'Per-user quota overrides',
      summary: 'Gives one person a different storage allowance than their role has: more for a photographer, less for a trial user, or zero to stop their uploads.',
      steps: ['Open Settings → Uploads and scroll to Per-user overrides.', 'Type the person’s email address and a quota in MB (0 blocks uploads).', 'Press the add button. The table shows each person’s quota and how much they have used.', 'Remove a row to put the person back on their role’s quota.'],
      tips: ['An override beats the role quota, and it is the only way to limit an Administrator.'],
      keywords: ['user', 'person', 'exception', 'custom quota', 'individual', 'storage', 'disk usage', 'email'],
    },
  ]),

  ...group('seo', 'Meta fields', [
    {
      id: 'seo.meta-keywords', label: 'Meta keywords field',
      summary: 'Adds a “Meta keywords” box to the page editor’s SEO panel and prints it as a keywords tag in the page head.',
      steps: ['Open Settings → SEO → Meta fields.', 'Tick the box.', 'Press Save settings.', 'Open any page or post: the SEO panel now has a Meta keywords field.'],
      tips: ['Google ignores meta keywords. Turn this on only if another search engine or a tool you use reads them.', 'The meta description field is always available whatever you choose here.', 'Needs the app-settings database migration to be applied.'],
      keywords: ['keywords', 'meta tag', 'search engine', 'google', 'page editor', 'seo panel', 'description'],
    },
  ]),
  ...group('seo', 'Tracking scripts', [
    {
      id: 'seo.header-script', label: 'Header scripts',
      summary: 'Code added to the <head> of every public page. This is where Google Tag Manager, Google Analytics, Meta Pixel and verification tags go.',
      steps: ['Copy the snippet your provider gives you for the head (for Google Tag Manager the first block).', 'Open Settings → SEO → Tracking scripts.', 'Paste it into “Header scripts”.', 'Press Save settings. The screen warns about any part that will be removed.', 'Open the public site, view its source and check the snippet is there.'],
      tips: ['Only script, noscript (with an iframe or image), link and meta tags are kept, and external addresses must use https.', 'The code runs for every visitor, so paste only code from a provider you trust.', 'It is not added to the admin or the page builder.', 'With `npm start` the server writes it into the page; on Vercel or `npm run dev` the browser adds it after loading.', 'If you use the cookie banner, tags can be held back until visitors agree: see Settings → Cookies & Privacy.'],
      keywords: ['google tag manager', 'gtm', 'analytics', 'google analytics', 'ga4', 'pixel', 'facebook pixel', 'tracking', 'head', 'script', 'verification', 'search console'],
    },
    {
      id: 'seo.body-script', label: 'Body scripts',
      summary: 'Code added right after the opening <body> tag of every public page, where Google Tag Manager’s noscript fallback belongs.',
      steps: ['Copy the second block your provider gives you (for Google Tag Manager the noscript iframe).', 'Open Settings → SEO → Tracking scripts.', 'Paste it into “Body scripts”.', 'Press Save settings.'],
      tips: ['The same filtering and trust rules as for header scripts apply.'],
      keywords: ['google tag manager', 'gtm', 'noscript', 'iframe', 'tracking', 'body', 'script', 'analytics'],
    },
  ]),

  ...group('engagement', 'Features', [
    {
      id: 'engagement.like', label: 'Like buttons',
      summary: 'The master switch for Like buttons. Off hides them everywhere, including shortcodes and Page Builder widgets placed by hand.',
      steps: ['Open Settings → Engagement → Features.', 'Tick “Like buttons”.', 'Press Save settings, then choose where they appear under “Where buttons appear automatically”.'],
      tips: ['Likes already made are kept and come back when you switch it on again.', 'Add one by hand with the `[rwp_like]` shortcode or the Page Builder Engagement Bar widget.'],
      keywords: ['heart', 'favourite', 'favorite', 'reactions', 'thumbs up', 'engagement'],
    },
    {
      id: 'engagement.save', label: 'Save buttons and saved collections',
      summary: 'Lets signed-in visitors bookmark posts and products and find them again in their saved collection.',
      steps: ['Open Settings → Engagement → Features.', 'Tick “Save buttons and saved collections”.', 'Press Save settings.'],
      tips: ['Switching it off hides the button everywhere; saved items are kept.', 'Add one by hand with `[rwp_save]`.'],
      keywords: ['bookmark', 'wishlist', 'favorites', 'collection', 'read later'],
    },
    {
      id: 'engagement.follow', label: 'Follow buttons for authors and categories, and the Following feed',
      summary: 'Lets visitors follow an author or a category and see new posts from them in a Following feed.',
      steps: ['Open Settings → Engagement → Features.', 'Tick the Follow option.', 'Press Save settings.'],
      tips: ['Category archives always offer Follow while follows are on.', 'Add one by hand with `[rwp_follow]`.'],
      keywords: ['subscribe', 'following feed', 'author', 'category', 'notifications'],
    },
    {
      id: 'engagement.views', label: 'View counts',
      summary: 'Shows how many times a post or product has been viewed. This only controls whether the number is displayed; “Count views” controls whether views are recorded.',
      steps: ['Open Settings → Engagement → Features.', 'Tick “View counts”.', 'Press Save settings.'],
      keywords: ['page views', 'popularity', 'statistics', 'counter', 'visits'],
    },
  ]),
  ...group('engagement', 'Where buttons appear automatically', [
    {
      id: 'engagement.like-posts', label: 'Like button under posts and on post cards',
      summary: 'Adds a Like button by itself below each post and on the post cards in the blog and archives.',
      steps: ['Make sure “Like buttons” is on under Features.', 'Tick this option.', 'Press Save settings.'],
      tips: ['Pages never get buttons automatically; put `[rwp_like]` in a page to add one.'],
      keywords: ['heart', 'blog', 'post card', 'automatic'],
    },
    {
      id: 'engagement.like-products', label: 'Like button on product pages',
      summary: 'Adds a Like button to shop product pages. Needs the shop plugin.',
      steps: ['Make sure “Like buttons” is on under Features.', 'Tick this option.', 'Press Save settings.'],
      keywords: ['shop', 'product', 'woocommerce', 'store', 'heart', 'wishlist'],
    },
    {
      id: 'engagement.follow-authors', label: 'Follow-the-author button under posts and on author archives',
      summary: 'Adds a Follow button for the post’s author below each post and on author archive pages.',
      steps: ['Make sure the Follow option is on under Features.', 'Tick this option.', 'Press Save settings.'],
      keywords: ['author', 'writer', 'subscribe', 'follow'],
    },
    {
      id: 'engagement.views-single', label: 'View count on single posts and products',
      summary: 'Shows the view count on each individual post and product page.',
      steps: ['Make sure “View counts” is on under Features.', 'Tick this option.', 'Press Save settings.'],
      keywords: ['page views', 'popularity', 'counter', 'product', 'post'],
    },
    {
      id: 'engagement.views-archive', label: 'View count on post cards in the blog and archives',
      summary: 'Shows the view count on every post card in the blog feed and archive pages.',
      steps: ['Make sure “View counts” is on under Features.', 'Tick this option.', 'Press Save settings.'],
      keywords: ['page views', 'popularity', 'counter', 'blog', 'archive', 'card'],
    },
  ]),
  ...group('engagement', 'Analytics', [
    {
      id: 'engagement.track-views', label: 'Count views',
      summary: 'Whether the site records views at all. While it is off, nothing is recorded, enforced by the database.',
      steps: ['Open Settings → Engagement → Analytics.', 'Tick “Count views”.', 'Press Save settings.', 'Read the totals under Dashboard → Analytics.'],
      tips: ['A view counts once per browser per item every 30 minutes and never for the author reading their own post.', 'No IP address, account or visitor id is stored, only hashes salted with a random value that is replaced every day, so they cannot be traced back.', 'Needs the engagement database migration.'],
      keywords: ['analytics', 'statistics', 'privacy', 'gdpr', 'tracking', 'visitors', 'page views', 'anonymous'],
    },
    {
      id: 'engagement.recount', label: 'Recount likes',
      summary: 'A button that recalculates every page’s like total from the individual likes. Use it if a count looks wrong.',
      steps: ['Open Settings → Engagement → Analytics.', 'Press “Recount likes”.', 'The message under the button says how many pages were corrected.'],
      keywords: ['fix likes', 'wrong count', 'repair', 'recalculate', 'rebuild counters'],
    },
  ]),

  ...group('languages', 'Languages this site offers', [
    {
      id: 'languages.supported', label: 'Languages this site offers',
      summary: 'The languages visitors can choose from. Each one you tick appears in the language switcher and gets its own Page Builder layout.',
      steps: ['Open Settings → Languages.', 'Tick every language the site should offer.', 'To add one that is not listed, type its code (for example `tr` or `pt-br`) and press Add language.', 'Press Save settings, then translate the interface under Settings → Translations.'],
      tips: ['The default site and admin languages cannot be unticked.', 'Persian, Arabic, Hebrew and Urdu are shown right to left automatically.', 'Codes outside the bundled list have no bundled font or translated interface strings until you add them under Translations.'],
      keywords: ['multilingual', 'translation', 'locale', 'persian', 'farsi', 'arabic', 'rtl', 'english', 'add language', 'bilingual'],
    },
  ]),
  ...group('languages', 'Defaults', [
    {
      id: 'languages.site-language', label: 'Public site language',
      summary: 'The language a visitor sees when they have never chosen one and none of their browser languages is offered.',
      steps: ['Open Settings → Languages → Defaults.', 'Choose the language from “Public site language”.', 'Press Save settings.'],
      tips: ['A visitor first gets the first of their browser languages that this site offers. Someone who uses the switcher keeps their choice in this browser.'],
      keywords: ['default language', 'visitor language', 'front end', 'public', 'locale'],
    },
    {
      id: 'languages.admin-language', label: 'Admin dashboard language',
      summary: 'The language of this admin area for people who have not picked their own.',
      steps: ['Open Settings → Languages → Defaults.', 'Choose the language from “Admin dashboard language”.', 'Press Save settings.'],
      tips: ['The admin has its own stored choice, so you can work in English on a Persian site.'],
      keywords: ['dashboard language', 'backend', 'admin interface', 'default language', 'locale'],
    },
  ]),
  ...group('languages', 'Language switcher', [
    {
      id: 'languages.switcher', label: 'Show the language switcher on the public site',
      summary: 'Shows a language menu in the site header so visitors can change language. It hides itself while the site offers only one language.',
      steps: ['Open Settings → Languages → Language switcher.', 'Tick “Show the language switcher on the public site”.', 'Press Save settings.'],
      tips: ['Appearance → Theme Editor → Header action buttons can hide it for one header layout without turning it off here.', 'Needs the i18n database migration.'],
      keywords: ['language menu', 'flag', 'dropdown', 'header', 'translate button', 'multilingual'],
    },
  ]),
];
