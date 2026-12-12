import type { SettingsTabInfo } from './types';

/** The Settings screens, in sidebar order: the heading and the sentence under it. Also searched. */
export const settingsTabs: SettingsTabInfo[] = [
  { id: 'site', label: 'Site', description: 'The site title, tagline, logo, icon, front page, and the profile and dashboard pages for signed-in people.' },
  { id: 'accounts', label: 'Accounts', description: 'Who can register and what they become, the sign-in pages, where signing in and out leads, and the admin toolbar.' },
  { id: 'emails', label: 'Emails', description: 'The registration confirmation, password reset and new-user emails: who sends them, what they say and where their links lead.' },
  { id: 'floating-login', label: 'Floating Login', description: 'A button fixed to a corner of every public page that opens a Log in / Register / Forgot password dialog.' },
  { id: 'general', label: 'General', description: 'What the public site shows, whose media each role sees, excerpts, and menu profile links.' },
  { id: 'loading-screen', label: 'Loading Screen', description: 'What visitors see while the site starts: the animation, your own image or none, its colours and text.' },
  { id: 'uploads', label: 'Uploads', description: 'File size and image dimension rules, and how much storage each role or person may use.' },
  { id: 'seo', label: 'SEO', description: 'Meta keywords in the page editor, and tracking scripts such as Google Tag Manager.' },
  { id: 'integrations', label: 'Integrations', description: 'Connections between this site and the services it works with. GitHub is connected here; the other cards say where their settings live today.' },
  { id: 'security', label: 'Session & Security', description: 'How long people stay signed in, the session cookie policy, and signing an account out of every device.' },
  { id: 'cookies', label: 'Cookies & Privacy', description: 'The first-visit cookie banner: what it says, which groups of cookies visitors can allow, how long their answer is kept, and which tracking tags wait for it.' },
  { id: 'anti-bot', label: 'Anti-bot & Verification', description: 'The honeypot, Cloudflare Turnstile or Google reCAPTCHA v3, and which public forms have to pass a check.' },
  { id: 'performance', label: 'Rate limiting & Speed', description: 'How many requests each address and account may make, the server-side page cache, and the browser caching headers.' },
  { id: 'indexing', label: 'SEO & Indexing', description: 'The generated /sitemap.xml and an editable /robots.txt.' },
  { id: 'engagement', label: 'Engagement', description: 'Like, Save and Follow buttons, view counts, and where the site shows them.' },
  { id: 'languages', label: 'Languages', description: 'The languages this site offers, the defaults for visitors and for the admin, and the public language switcher.' },
  { id: 'translations', label: 'Translations', description: 'Reword any interface string, translate it into the languages this site offers, and import or export them for a translator.' },
  { id: 'roles', label: 'Roles', description: 'Add capabilities to a role, or to one person on top of their role.' },
  { id: 'backup', label: 'Backup', description: 'Download the whole site as one file, or restore a backup onto this site.' },
  { id: 'advanced', label: 'Advanced', description: 'Destructive operations. Everything on this screen is permanent.' },
];

export const settingsTabById = (id: string) => settingsTabs.find((tab) => tab.id === id);
