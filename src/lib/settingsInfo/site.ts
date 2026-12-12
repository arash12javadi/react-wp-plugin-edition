import { group } from './types';

/** Settings → Site (src/components/settings/SiteSettingsPanel.tsx). */
export const siteEntries = [
  ...group('site', 'Identity', [
    {
      id: 'site.title', label: 'Site title',
      summary: 'The name of your site. It shows in the admin sidebar, the public header, the browser tab and search results.',
      steps: ['Open Settings → Site.', 'Type the name into “Site title” (it cannot be empty).', 'Press Save settings.'],
      tips: ['Keep it short: search engines cut titles at around 60 characters.'],
      keywords: ['name', 'website name', 'brand', 'heading', 'blog name', 'metadata'],
    },
    {
      id: 'site.tagline', label: 'Tagline',
      summary: 'A short line that says what the site is about. It can appear under the title in the header and in site metadata.',
      steps: ['Open Settings → Site.', 'Type a few words into “Tagline”.', 'Press Save settings.'],
      keywords: ['slogan', 'subtitle', 'description', 'strapline', 'motto'],
    },
    {
      id: 'site.icon', label: 'Site icon',
      summary: 'The small picture in the browser tab and in bookmarks (the favicon).',
      steps: ['Open Settings → Site.', 'Press “Choose from Media Library” beside Site icon, or paste an image address.', 'Press Save settings. The tab icon updates straight away.'],
      tips: ['Use a square image of at least 512×512 pixels. PNG works everywhere.'],
      keywords: ['favicon', 'tab icon', 'browser icon', 'bookmark icon', 'app icon', 'logo small'],
    },
  ]),
  ...group('site', 'Header logo', [
    {
      id: 'site.logo', label: 'Logo',
      summary: 'The image shown in the public header. It links to the home page.',
      steps: ['Open Settings → Site → Header logo.', 'Press “Choose from Media Library” and pick or upload an image, or paste an address.', 'Choose what the header shows (next setting) and press Save settings.'],
      tips: ['A wide PNG or SVG with a transparent background works best.', 'Press Remove to go back to text only.'],
      keywords: ['brand', 'header image', 'branding', 'upload logo', 'identity', 'svg', 'png'],
    },
    {
      id: 'site.header-display', label: 'Header shows',
      summary: 'Chooses what the public header displays: the logo, the title, the tagline, or a combination.',
      steps: ['Open Settings → Site → Header logo.', 'Pick an option from “Header shows”.', 'Press Save settings and check the preview under Logo height.'],
      tips: ['If you pick a logo option but no logo is set, the header falls back to the title and tagline.', 'With a logo only, the title is still used as the logo’s text for screen readers and search engines.'],
      keywords: ['header', 'logo or title', 'show tagline', 'hide title', 'branding', 'display'],
    },
    {
      id: 'site.logo-height', label: 'Logo height',
      summary: 'How tall the header logo is, in pixels (16 to 200).',
      steps: ['Open Settings → Site → Header logo.', 'Type a height between 16 and 200.', 'Check the preview, then press Save settings.'],
      keywords: ['logo size', 'bigger logo', 'smaller logo', 'pixels', 'resize'],
    },
  ]),
  ...group('site', 'Pages', [
    {
      id: 'site.home-page', label: 'Home page',
      summary: 'What visitors see at your site’s main address: a page you choose, or the latest blog posts.',
      steps: ['Create the page you want under Content → Add page and publish it.', 'Open Settings → Site.', 'Choose it in “Home page” (choose “Latest posts” for a blog front page).', 'Press Save settings.'],
      tips: ['When you pick a static page, also set a Posts page, or your blog feed has no address.'],
      keywords: ['front page', 'homepage', 'landing page', 'start page', 'main page', 'static page', 'blog'],
    },
    {
      id: 'site.posts-page', label: 'Posts page',
      summary: 'The page whose address shows your blog feed when the front page is a static page.',
      steps: ['Create and publish an empty page called, for example, Blog.', 'Open Settings → Site and choose a Home page first (this box is disabled until you do).', 'Choose the blog page in “Posts page”.', 'Press Save settings.'],
      keywords: ['blog page', 'news page', 'feed', 'articles', 'archive page'],
    },
    {
      id: 'site.profile-page', label: 'User profile page',
      summary: 'The page that shows a signed-in person’s profile. Menu links to #profile_url# lead here.',
      steps: ['Open Settings → Site.', 'Choose an existing page, or let the picker create one for you.', 'Optionally type a custom address for a plugin route.', 'Press Save settings.'],
      keywords: ['account page', 'my profile', 'member area', 'user page', 'profile url'],
    },
    {
      id: 'site.dashboard-page', label: 'User dashboard page',
      summary: 'The page signed-in people land on as their personal dashboard.',
      steps: ['Open Settings → Site.', 'Choose an existing page, or let the picker create one for you.', 'Optionally type a custom address for a plugin route.', 'Press Save settings.'],
      keywords: ['member dashboard', 'account area', 'my account', 'customer area', 'dashboard url'],
    },
  ]),
  ...group('site', 'Layout', [
    {
      id: 'site.home-layout', label: 'Home and archive width',
      summary: 'How wide the blog feed and archive pages are: Boxed, Wide or Full width.',
      steps: ['Open Settings → Site.', 'Choose a width in “Home and archive width”.', 'Press Save settings.'],
      tips: ['Individual pages set their own width in the editor; this applies to the blog feed and archives.'],
      keywords: ['layout', 'container', 'full width', 'boxed', 'wide', 'page width'],
    },
    {
      id: 'site.posts-per-page', label: 'Number of recent posts shown on archive pages',
      summary: 'How many posts appear on each page of the blog feed and archives before the next-page links.',
      steps: ['Open Settings → Site.', 'Type a number from 1 to 100.', 'Press Save settings.'],
      keywords: ['pagination', 'posts per page', 'blog size', 'items per page', 'how many posts'],
    },
  ]),
];
