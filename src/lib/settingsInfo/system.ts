import { group } from './types';

/** Settings → Emails and Loading Screen. */
export const messageEntries = [
  ...group('emails', 'Who sends account emails', [
    {
      id: 'emails.sender', label: 'Who sends account emails',
      summary: 'Chooses whether Supabase sends the confirmation and password reset emails with its default wording, or this site sends them with your wording and through your own email service.',
      steps: ['Set up an email service under Settings → Integrations → Email.', 'Open Settings → Emails → Who sends account emails.', 'Choose “This site sends them”.', 'Wait for the green “Ready” message; a warning explains what is still missing.', 'Edit the wording under “The emails” and press “Send me a test”.'],
      tips: ['While Supabase sends them, edit the wording in the Supabase dashboard; use “Copy for Supabase” beside each email to paste it there.', 'If the site cannot send yet, Supabase keeps sending its own, so nobody is left without an email.'],
      keywords: ['smtp', 'mail', 'transactional email', 'confirmation email', 'reset email', 'supabase email', 'sender', 'resend', 'mailgun'],
    },
    {
      id: 'emails.from-name', label: '“From” name',
      summary: 'The sender name people see in their inbox, for example your site’s name.',
      steps: ['Open Settings → Emails → Who sends account emails (choose “This site sends them”).', 'Type the name in “From” name.', 'Press Save.'],
      tips: ['The sending address itself is set on the Email card in Settings → Integrations, because mail services only accept a verified sender.'],
      keywords: ['sender name', 'from address', 'display name', 'inbox', 'reply'],
    },
    {
      id: 'emails.site-url', label: 'Site address used in email links',
      summary: 'The web address every link in account emails starts with. It must be your real public address.',
      steps: ['Open Settings → Emails while using your real site address in the browser.', 'Check the address under “Site address used in email links”.', 'Press Save.'],
      tips: ['If the server sets `SITE_URL`, that wins. Links are never built from the visitor’s request, so nobody can poison them.'],
      keywords: ['domain', 'url', 'link', 'base url', 'site_url', 'wrong link', 'localhost'],
    },
  ]),
  ...group('emails', 'Where the links lead', [
    {
      id: 'emails.redirects', label: 'Where the email links lead',
      summary: 'Where people land after clicking Confirm my account, Choose a new password, or finishing registration.',
      steps: ['Open Settings → Emails → Where the links lead.', 'For each link choose a page or path.', 'If Supabase sends the emails, add `<your site>/**` under Supabase → Authentication → URL Configuration → Redirect URLs.', 'Press Save.'],
      keywords: ['confirmation link', 'reset link', 'redirect', 'landing page', 'after confirm', 'thank you page'],
    },
  ]),
  ...group('emails', 'What the forms say', [
    {
      id: 'emails.after-register', label: 'After registering',
      summary: 'The message shown on the form right after someone registers, typically “check your email”. `{email}` is replaced by the address that was typed.',
      steps: ['Open Settings → Emails → What the forms say.', 'Edit “After registering”.', 'Press Save.'],
      keywords: ['confirmation message', 'success message', 'registration message', 'check your inbox', 'wording'],
    },
    {
      id: 'emails.after-reset', label: 'After asking for a password reset',
      summary: 'The message shown after someone asks for a password reset.',
      steps: ['Open Settings → Emails → What the forms say.', 'Edit “After asking for a password reset”.', 'Press Save.'],
      tips: ['The same text appears whether or not the address has an account, so the form cannot be used to find out who is registered.'],
      keywords: ['forgot password message', 'reset confirmation', 'wording', 'privacy'],
    },
  ]),
  ...group('emails', 'Look', [
    {
      id: 'emails.color', label: 'Header and button colour',
      summary: 'The colour of the email header bar and its button.',
      steps: ['Open Settings → Emails → Look.', 'Pick a colour that matches your brand.', 'Check the preview under each email, then press Save.'],
      keywords: ['brand colour', 'color', 'email design', 'accent', 'theme'],
    },
    {
      id: 'emails.logo', label: 'Email logo',
      summary: 'The logo at the top of every account email.',
      steps: ['Open Settings → Emails → Look.', 'Press “Choose from Media Library” or paste an image address.', 'Press Save.'],
      tips: ['Use a PNG or JPG: many email apps do not show SVG.'],
      keywords: ['branding', 'image', 'header logo', 'email header'],
    },
    {
      id: 'emails.logo-width', label: 'Logo width (pixels)',
      summary: 'How wide the logo is in the email.',
      steps: ['Open Settings → Emails → Look.', 'Type a width in pixels.', 'Press Save.'],
      keywords: ['logo size', 'resize', 'pixels'],
    },
    {
      id: 'emails.footer', label: 'Footer text',
      summary: 'The small print under every account email. `{site_title}` is replaced by your site’s name.',
      steps: ['Open Settings → Emails → Look.', 'Edit “Footer text”.', 'Press Save.'],
      keywords: ['signature', 'small print', 'legal', 'address', 'unsubscribe', 'company details'],
    },
  ]),
  ...group('emails', 'The emails', [
    {
      id: 'emails.templates', label: 'Email subject, heading, text and button',
      summary: 'Each email (Confirm a new account, Reset a password, New registration notice) has its own subject, heading, body text and button text. Placeholders such as `{site_title}` are filled in when it is sent.',
      steps: ['Open Settings → Emails → The emails.', 'Open the email you want to change.', 'Edit the subject, heading, text and button text.', 'Press “Send me a test” to receive a sample.', 'Press Save.'],
      tips: ['Choose Custom HTML to write the whole email yourself; the placeholders still work.', 'Unknown placeholders are flagged before you save.', 'The “Send this email” switch turns one email off.'],
      keywords: ['template', 'wording', 'subject line', 'message', 'html email', 'placeholder', 'customize email', 'welcome email', 'test email'],
    },
    {
      id: 'emails.admin-notice', label: 'New registration notice goes to',
      summary: 'The addresses told when someone registers (the “New registration” email). Separate several with commas.',
      steps: ['Open Settings → Emails → The emails.', 'Type one or more addresses in “New registration notice goes to”.', 'Turn on “Send this email” for the notice, then press Save.'],
      tips: ['Only used while the site sends account emails. The notice is off by default.'],
      keywords: ['admin notification', 'new user alert', 'notify me', 'recipient', 'administrator email'],
    },
  ]),

  ...group('loading-screen', 'Show', [
    {
      id: 'loading-screen.enabled', label: 'Show a loading screen while the site starts',
      summary: 'Displays a branded screen for the moment the site takes to start, instead of an empty page.',
      steps: ['Open Settings → Loading Screen.', 'Tick “Show a loading screen while the site starts”.', 'Press Save settings.'],
      keywords: ['preloader', 'splash screen', 'spinner', 'startup', 'blank page', 'white screen', 'loader'],
    },
    {
      id: 'loading-screen.where', label: 'Where the loading screen appears',
      summary: 'Everywhere, on the public site only, or in the admin and page builder only.',
      steps: ['Open Settings → Loading Screen.', 'Choose an option in “Where”.', 'Press Save settings.'],
      keywords: ['public site', 'admin only', 'show on', 'frontend', 'backend', 'preloader'],
    },
  ]),
  ...group('loading-screen', 'Animation', [
    {
      id: 'loading-screen.style', label: 'Animation style',
      summary: 'What moves on the loading screen: the React-WP logo, a spinning ring, bouncing dots, a thin bar, or your own image.',
      steps: ['Open Settings → Loading Screen → Animation.', 'Pick a style.', 'Check the preview at the bottom, then press Save settings.'],
      keywords: ['spinner', 'dots', 'progress bar', 'logo animation', 'loader style', 'preloader'],
    },
    {
      id: 'loading-screen.image', label: 'Loading screen image',
      summary: 'Your own picture to show instead of the built-in animation. Choose the “Your own image” style first.',
      steps: ['Open Settings → Loading Screen → Animation and pick “Your own image or logo”.', 'Choose an image from the Media Library or paste an address.', 'Press Save settings.'],
      tips: ['If no valid image is set, the built-in logo is used instead.', 'A small, transparent PNG or SVG loads fastest.'],
      keywords: ['logo', 'picture', 'custom image', 'brand', 'gif', 'upload'],
    },
    {
      id: 'loading-screen.image-size', label: 'Image size',
      summary: 'How large your own image is on the loading screen, in pixels.',
      steps: ['Open Settings → Loading Screen → Animation (with your own image).', 'Move the slider.', 'Press Save settings.'],
      keywords: ['logo size', 'pixels', 'bigger', 'smaller', 'resize'],
    },
    {
      id: 'loading-screen.image-animation', label: 'Image animation',
      summary: 'How your own image moves: Pulse, Float up and down, Spin, or No animation.',
      steps: ['Open Settings → Loading Screen → Animation (with your own image).', 'Choose an animation.', 'Press Save settings.'],
      keywords: ['pulse', 'spin', 'bounce', 'fade', 'motion', 'animate'],
    },
  ]),
  ...group('loading-screen', 'Text', [
    {
      id: 'loading-screen.title', label: 'Name under the animation',
      summary: 'The text shown beneath the animation. Most sites put their own name here, or leave it empty.',
      steps: ['Open Settings → Loading Screen → Text.', 'Type a name, or leave it empty for none.', 'Press Save settings.'],
      tips: ['“React-WP” shows the built-in two-colour name.'],
      keywords: ['site name', 'brand name', 'caption', 'heading', 'text'],
    },
    {
      id: 'loading-screen.label', label: 'Show what is loading',
      summary: 'Shows a short status line such as “Loading the page…” under the name.',
      steps: ['Open Settings → Loading Screen → Text.', 'Tick “Show what is loading”.', 'Press Save settings.'],
      keywords: ['status text', 'loading message', 'progress text'],
    },
    {
      id: 'loading-screen.progress', label: 'Show the progress bar',
      summary: 'Shows a thin bar that fills as the site starts.',
      steps: ['Open Settings → Loading Screen → Text.', 'Tick “Show the progress bar”.', 'Press Save settings.'],
      keywords: ['progress', 'loading bar', 'percentage'],
    },
  ]),
  ...group('loading-screen', 'Colours', [
    {
      id: 'loading-screen.colours', label: 'Background, accent and text colours',
      summary: 'Colours of the loading screen: the background behind everything, the accent for the bar, spinner and dots, and the text colour for the name and status.',
      steps: ['Open Settings → Loading Screen → Colours.', 'Tick a colour to override the built-in one, then pick it.', 'Untick it to go back to the built-in colour.', 'Check the preview and press Save settings.'],
      keywords: ['color', 'brand colour', 'dark background', 'theme', 'hex', 'palette'],
    },
    {
      id: 'loading-screen.css', label: 'CSS for the loading screen',
      summary: 'Extra styling for people who know CSS. Applied before the page is drawn.',
      steps: ['Open Settings → Loading Screen and expand “Custom CSS (advanced)”.', 'Write rules for `.rwp-boot` and its parts: `.rwp-boot-logo`, `.rwp-boot-name`, `.rwp-boot-label`, `.rwp-boot-track`, `.rwp-boot-fill`.', 'Check the preview and press Save settings.'],
      keywords: ['custom css', 'style', 'stylesheet', 'advanced', 'gradient', 'developer'],
    },
  ]),
];
