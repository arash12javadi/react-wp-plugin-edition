import { group } from './types';

/** Settings → Accounts, Floating Login and Cookies & Privacy. */
export const accountEntries = [
  ...group('accounts', 'Registration', [
    {
      id: 'accounts.registration', label: 'Anyone can register',
      summary: 'Lets visitors create their own account from the Register page. Turn it off for a site where you add every user yourself.',
      steps: ['Open Settings → Accounts.', 'Tick or untick “Anyone can register”.', 'Press Save account settings.', 'Test by opening `/register` while signed out.'],
      tips: ['With registration off, the Register page, the Register tab of the floating login and the register link are hidden.', 'Pair it with the Anti-bot settings if you leave it on, so bots cannot fill your user list with fake accounts.'],
      keywords: ['signup', 'sign up', 'join', 'create account', 'membership', 'users', 'open registration', 'new users'],
    },
    {
      id: 'accounts.default-role', label: 'New user default role',
      summary: 'The role every new account gets when someone registers: Subscriber, Contributor, Author and so on.',
      steps: ['Open Settings → Accounts.', 'Choose a role in “New user default role”.', 'Press Save account settings.'],
      tips: ['The database applies it when the account is created, so a sign-up request cannot ask for a higher role.', 'Administrator and Super Admin are not offered on purpose. Promote those people by hand under Users.', 'What each role may do is set under Settings → Roles.'],
      keywords: ['permission', 'subscriber', 'customer', 'member', 'capability', 'user level', 'role', 'who can'],
    },
  ]),
  ...group('accounts', 'Sign-in pages', [
    {
      id: 'accounts.login-page', label: 'Log in page',
      summary: 'The page shown at /login. Choose one of your own pages to design the sign-in screen with the page editor or Page Builder.',
      steps: ['Open Settings → Accounts → Sign-in pages.', 'Choose a page in “Log in page”, or let the picker create one.', 'Edit that page and put `[rwp_login_form]` where the form belongs.', 'Press Save account settings.'],
      tips: ['The shortcode takes `title`, `subtitle`, `button` and `redirect` attributes; Dashboard → Guide lists them all.', 'If the chosen page is unpublished or deleted the built-in screen is shown, so nobody is locked out.'],
      keywords: ['sign in page', 'login screen', 'login form', 'shortcode', 'rwp_login_form', 'custom login', 'design login'],
    },
    {
      id: 'accounts.register-page', label: 'Registration page',
      summary: 'The page shown at /register while “Anyone can register” is on.',
      steps: ['Open Settings → Accounts → Sign-in pages.', 'Choose a page in “Registration page”, or let the picker create one.', 'Put `[rwp_register_form]` on that page.', 'Press Save account settings.'],
      keywords: ['sign up page', 'register form', 'signup', 'rwp_register_form', 'custom registration'],
    },
    {
      id: 'accounts.lost-password-page', label: 'Lost password page',
      summary: 'The page that sends the password reset email and is where its link returns to let the person choose a new password.',
      steps: ['Open Settings → Accounts → Sign-in pages.', 'Choose a page in “Lost password page”, or let the picker create one.', 'Put `[rwp_lost_password_form]` on that page.', 'Press Save account settings.'],
      tips: ['In Supabase, add `<your site>/lost-password` under Authentication → URL Configuration → Redirect URLs, or reset links go to the Site URL.'],
      keywords: ['forgot password', 'reset password', 'password reset', 'recover account', 'rwp_lost_password_form'],
    },
  ]),
  ...group('accounts', 'Redirects', [
    {
      id: 'accounts.login-redirect', label: 'After signing in or registering',
      summary: 'Where people go after they sign in or register, when the link did not ask for a specific page.',
      steps: ['Open Settings → Accounts → Redirects.', 'Pick a preset or type a path such as `/dashboard`.', 'Press Save account settings.'],
      tips: ['A “Log in” link remembers the page the visitor was on (`?redirect=`), and that always wins.'],
      keywords: ['redirect', 'after login', 'landing page', 'where to go', 'send to', 'dashboard', 'return'],
    },
    {
      id: 'accounts.logout-redirect', label: 'After signing out',
      summary: 'Where people land after pressing any Log out button: the toolbar, menus, the login shortcode, the user dashboard and the admin.',
      steps: ['Open Settings → Accounts → Redirects.', 'Pick a preset or type a path such as `/`.', 'Press Save account settings.'],
      keywords: ['redirect', 'after logout', 'sign out', 'goodbye page', 'log out'],
    },
  ]),
  ...group('accounts', 'Toolbar and navigation', [
    {
      id: 'accounts.admin-toolbar', label: 'Show the admin toolbar on the public site to',
      summary: 'Decides who sees the dark toolbar across the top of the public site, with Dashboard, Edit page, Profile and Log out, like WordPress.',
      steps: ['Open Settings → Accounts.', 'Choose who sees it in “Show the admin toolbar on the public site to”.', 'Press Save account settings, then view the public site while signed in.'],
      tips: ['The admin always has it. Hiding it only removes the bar; menus and `[rwp_login]` still offer signing out.', 'Choose “Nobody” for clients who should see the site exactly as visitors do.'],
      keywords: ['admin bar', 'top bar', 'black bar', 'edit page link', 'hide toolbar', 'wordpress bar', 'frontend toolbar'],
    },
    {
      id: 'accounts.view-site', label: '“View site” opens the site',
      summary: 'Whether the “View site” links in the admin open the public site in the same tab or in a new one.',
      steps: ['Open Settings → Accounts.', 'Choose “In the same tab” or “In a new tab”.', 'Press Save account settings.'],
      tips: ['A new tab keeps the admin screen exactly as you left it, which is handy while designing.', 'Links in the Pages & Posts tables always open in a new tab.'],
      keywords: ['new tab', 'same tab', 'visit site', 'preview site', 'open site', 'link behaviour'],
    },
    {
      id: 'accounts.auth-links', label: 'Show login and register links in the site navigation',
      summary: 'Adds Log in and Register links to the public navigation automatically.',
      steps: ['Open Settings → Accounts.', 'Tick or untick “Show login and register links in the site navigation”.', 'Press Save account settings.'],
      tips: ['The `[rwp_login]` shortcode keeps working either way: put it on any page for a login/logout button, with `label="Sign in"` or `style="link"` if you like.'],
      keywords: ['menu', 'navigation', 'header links', 'login button', 'register button', 'hide login', 'nav'],
    },
  ]),
  ...group('accounts', 'Social sign-in', [
    {
      id: 'accounts.google', label: 'Show the Google button',
      summary: 'Shows “Continue with Google” on the sign-in and registration forms.',
      steps: ['In Supabase open Authentication → Providers, enable Google and paste the client ID and secret from Google Cloud Console.', 'In Supabase open Authentication → URL Configuration and add `<your site>/login` to Redirect URLs.', 'Back here tick “Show the Google button” and press Save account settings.'],
      tips: ['This switch only shows or hides the button. Without the Supabase steps the button returns an error.'],
      keywords: ['google login', 'google sign in', 'oauth', 'social login', 'sso', 'gmail', 'supabase provider'],
    },
    {
      id: 'accounts.facebook', label: 'Show the Facebook button',
      summary: 'Shows “Continue with Facebook” on the sign-in and registration forms.',
      steps: ['In Supabase open Authentication → Providers, enable Facebook and paste the app ID and secret from Meta for Developers.', 'In Supabase open Authentication → URL Configuration and add `<your site>/login` to Redirect URLs.', 'Back here tick “Show the Facebook button” and press Save account settings.'],
      tips: ['This switch only shows or hides the button. Without the Supabase steps the button returns an error.'],
      keywords: ['facebook login', 'meta login', 'oauth', 'social login', 'sso', 'supabase provider'],
    },
  ]),
  ...group('accounts', 'Comments', [
    {
      id: 'accounts.comments', label: 'Enable comments across the site',
      summary: 'Turns the comment form and existing comments on or off for the whole site.',
      steps: ['Open Settings → Accounts → Comments.', 'Tick or untick “Enable comments across the site”.', 'Press Save account settings.'],
      tips: ['Commenting needs an account. Individual pages and posts can close their comments in the editor.'],
      keywords: ['discussion', 'reply', 'feedback', 'turn off comments', 'disable comments', 'blog comments'],
    },
    {
      id: 'accounts.comment-moderation', label: 'Hold new comments for approval',
      summary: 'New comments wait in Comments until a moderator (Editor or above) approves them.',
      steps: ['Open Settings → Accounts → Comments.', 'Tick “Hold new comments for approval”.', 'Press Save account settings.', 'Approve comments under Comments.'],
      keywords: ['moderation', 'approve comments', 'pending', 'spam comments', 'review comments'],
    },
    {
      id: 'accounts.comment-depth', label: 'Maximum reply depth',
      summary: 'How many levels of replies are indented before further replies line up at the last level (1 to 10).',
      steps: ['Open Settings → Accounts → Comments.', 'Type a number from 1 to 10.', 'Press Save account settings.'],
      tips: ['Replies nest without limit in the database; this only caps how far they are indented. 3 to 5 reads well on phones.'],
      keywords: ['nested comments', 'threads', 'indent', 'replies', 'comment levels'],
    },
  ]),

  ...group('floating-login', 'Button', [
    {
      id: 'floating-login.enabled', label: 'Show the floating login button on the public site',
      summary: 'Adds a button fixed to a corner of every public page that opens a Log in / Register / Forgot password dialog.',
      steps: ['Open Settings → Floating Login → Button.', 'Tick “Show the floating login button on the public site”.', 'Press Save and watch the live preview on the right.'],
      tips: ['It is never shown to signed-in people, nor on /login, /register and the other account pages.'],
      keywords: ['login button', 'popup login', 'modal', 'sign in button', 'floating button', 'quick login'],
    },
    {
      id: 'floating-login.text', label: 'Button text',
      summary: 'The words on the floating button, such as “Log in” or “Member area”.',
      steps: ['Open Settings → Floating Login → Button.', 'Type the text.', 'Press Save.'],
      keywords: ['label', 'caption', 'wording', 'button label', 'sign in text'],
    },
    {
      id: 'floating-login.position', label: 'Floating login position',
      summary: 'Which corner of the screen the button sits in.',
      steps: ['Open Settings → Floating Login → Button.', 'Choose a corner in “Position”.', 'Press Save.'],
      tips: ['If another floating button already uses the bottom-right corner, choose a different one here.'],
      keywords: ['corner', 'bottom right', 'bottom left', 'top', 'place', 'location', 'overlap'],
    },
    {
      id: 'floating-login.theme', label: 'Floating login theme',
      summary: 'The colour style of the floating button and its dialog: Dark, Light, or Glass (frosted and see-through).',
      steps: ['Open Settings → Floating Login → Button.', 'Choose a style in “Theme”.', 'Check the live preview, then press Save.'],
      keywords: ['colour', 'color', 'dark', 'light', 'appearance', 'style', 'look'],
    },
  ]),
  ...group('floating-login', 'Dialog', [
    {
      id: 'floating-login.registration', label: 'Show the Register tab',
      summary: 'Adds a Register tab to the login dialog so visitors can sign up without leaving the page.',
      steps: ['Open Settings → Floating Login → Dialog.', 'Tick “Show the Register tab”.', 'Press Save.'],
      tips: ['It stays hidden while Settings → Accounts → “Anyone can register” is off; the screen warns you when that is the case.'],
      keywords: ['signup', 'sign up', 'register tab', 'create account', 'join'],
    },
    {
      id: 'floating-login.remember', label: 'Show a “Keep me signed in” box on the Log in tab',
      summary: 'Lets visitors choose to stay signed in for the long “Remember me” period.',
      steps: ['Open Settings → Floating Login → Dialog.', 'Tick the box.', 'Press Save.'],
      tips: ['The length of a remembered session is set under Settings → Session & Security.'],
      keywords: ['remember me', 'stay logged in', 'keep signed in', 'session'],
    },
    {
      id: 'floating-login.redirect', label: 'Redirect after login',
      summary: 'Where visitors go after signing in through the floating dialog.',
      steps: ['Open Settings → Floating Login → Dialog.', 'Type `current` (or leave empty) to stay on the page, or a path such as `/dashboard`, or a full https:// address.', 'Press Save.'],
      keywords: ['after login', 'landing page', 'send to', 'redirect url', 'where to go'],
    },
  ]),

  ...group('cookies', 'Banner', [
    {
      id: 'cookies.enabled', label: 'Ask visitors about cookies on their first visit',
      summary: 'Shows the cookie banner the first time someone visits. Off means everything optional runs for everyone and no banner is shown.',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Tick “Ask visitors about cookies on their first visit”.', 'Choose the approach, wording and choices below, then press Save.', 'Open the site in a private window to see the banner.'],
      tips: ['Whether running without a banner is allowed depends on where your visitors are. This screen is a tool, not legal advice.'],
      keywords: ['gdpr', 'ccpa', 'consent', 'privacy', 'cookie notice', 'cookie banner', 'eprivacy', 'law', 'compliance'],
    },
    {
      id: 'cookies.mode', label: 'Approach',
      summary: 'Chooses between “Ask first” (nothing optional runs until the visitor says yes, as GDPR requires) and “Tell and allow” (optional cookies run, and the visitor can say no).',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Choose an approach.', 'Press Save.'],
      tips: ['Choose “Ask first” if you have visitors in the EU, UK or other opt-in regions.'],
      keywords: ['opt in', 'opt out', 'gdpr', 'ask first', 'notice', 'consent mode', 'legal'],
    },
    {
      id: 'cookies.layout', label: 'Banner shape',
      summary: 'The banner’s shape: a bar across the page, a box in a corner, or a centred dialog with the page dimmed behind it.',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Choose a shape under “Shape”.', 'Check the live preview and press Save.'],
      keywords: ['bar', 'box', 'popup', 'modal', 'dialog', 'layout', 'design', 'appearance'],
    },
    {
      id: 'cookies.position', label: 'Banner position',
      summary: 'Where the banner sits on the screen: Top, Bottom, Bottom left or Bottom right.',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Choose a position.', 'Press Save.'],
      keywords: ['top', 'bottom', 'corner', 'place', 'location'],
    },
    {
      id: 'cookies.theme', label: 'Banner colours',
      summary: 'The colour scheme of the banner: Light, Dark, or matching each visitor’s own light or dark setting.',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Choose a scheme under “Colours”.', 'Press Save.'],
      keywords: ['colour', 'color', 'dark mode', 'light', 'theme', 'style'],
    },
    {
      id: 'cookies.accent', label: 'Button colour',
      summary: 'The colour of the banner’s main button, as a hex code such as #4f46e5.',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Pick a colour or type a hex code.', 'The screen warns if the text on it would be hard to read. Press Save.'],
      keywords: ['accent', 'brand colour', 'hex', 'color picker', 'primary colour', 'contrast'],
    },
    {
      id: 'cookies.reopen', label: 'Show a floating “Cookie settings” button',
      summary: 'Keeps a small button on every page so visitors can change their cookie choice later.',
      steps: ['Open Settings → Cookies & Privacy → Banner.', 'Tick the floating button option.', 'Press Save.'],
      tips: ['Letting people change their mind easily is required in many regions.'],
      keywords: ['change consent', 'withdraw consent', 'preferences button', 'manage cookies', 'reopen banner'],
    },
  ]),
  ...group('cookies', 'Wording', [
    {
      id: 'cookies.title', label: 'Banner title',
      summary: 'The heading of the cookie banner.',
      steps: ['Open Settings → Cookies & Privacy → Wording.', 'Edit “Title”.', 'Press Save.'],
      keywords: ['heading', 'text', 'wording', 'translate'],
    },
    {
      id: 'cookies.message', label: 'Banner message',
      summary: 'The explanation shown in the banner: what cookies you use and why, in plain words.',
      steps: ['Open Settings → Cookies & Privacy → Wording.', 'Edit “Message”.', 'Press Save.'],
      keywords: ['text', 'description', 'explanation', 'wording', 'notice', 'policy text'],
    },
    {
      id: 'cookies.buttons', label: 'Banner button labels',
      summary: 'The words on the banner’s buttons: Accept, Refuse, Choose and Save.',
      steps: ['Open Settings → Cookies & Privacy → Wording.', 'Edit the four button boxes.', 'Press Save.'],
      tips: ['Keep Accept and Refuse equally clear; regulators expect refusing to be as easy as accepting.'],
      keywords: ['accept', 'reject', 'refuse', 'decline', 'allow', 'save choices', 'labels', 'wording'],
    },
    {
      id: 'cookies.policy-page', label: 'Cookie policy page and link text',
      summary: 'The page the banner links to for details, and the words of that link.',
      steps: ['Create and publish a page that describes your cookies.', 'Open Settings → Cookies & Privacy → Wording.', 'Type its path (for example `/cookie-policy`) or an https:// address under “Cookie policy page”; leave it empty to show no link.', 'Edit “Link text” and press Save.'],
      tips: ['“Accept” and “Refuse” are always shown at the same size and weight, so refusing is as easy as agreeing.'],
      keywords: ['privacy policy', 'legal page', 'learn more', 'cookie page', 'terms'],
    },
  ]),
  ...group('cookies', 'What visitors can choose', [
    {
      id: 'cookies.categories', label: 'Optional cookie groups (Preferences, Statistics, Marketing)',
      summary: 'Which optional groups of cookies visitors may allow: Preferences, Statistics and Marketing. “Necessary” is always on.',
      steps: ['Open Settings → Cookies & Privacy → What visitors can choose.', 'Tick each optional group you want to offer.', 'Press Save.'],
      tips: ['Preferences remembers the visitor’s language. Statistics (analytics) covers the anonymous view counter and any tracking tags you assign to it. Marketing is for advertising tags and plugins; nothing in core uses it.', 'The table “Cookies this site sets” lists every cookie and why it exists.'],
      keywords: ['necessary', 'analytics cookies', 'marketing cookies', 'preferences cookies', 'groups', 'categories', 'what cookies'],
    },
    {
      id: 'cookies.scripts-category', label: 'Tracking tags (Settings → SEO)',
      summary: 'Holds the tracking scripts you pasted under Settings → SEO back until the visitor allows the chosen group.',
      steps: ['Paste your tag under Settings → SEO → Tracking scripts.', 'Open Settings → Cookies & Privacy → What visitors can choose.', 'Choose the group those tags belong to (usually Analytics or Marketing).', 'Press Save.'],
      tips: ['Until the visitor allows that group, the scripts are neither written into the page nor run.', 'Code added in the Theme Editor is not held back.'],
      keywords: ['google tag manager', 'gtm', 'analytics', 'pixel', 'block scripts', 'consent mode', 'tracking'],
    },
    {
      id: 'cookies.gpc', label: 'Treat “Global Privacy Control” as a refusal',
      summary: 'Respects the browser signal that means “do not sell or share my data” by treating it as a refusal of optional cookies.',
      steps: ['Open Settings → Cookies & Privacy → What visitors can choose.', 'Tick the box.', 'Press Save.'],
      tips: ['It only matters with the “Tell and allow” approach; “Ask first” already refuses until the visitor says yes.'],
      keywords: ['gpc', 'do not track', 'dnt', 'ccpa', 'opt out signal', 'privacy signal'],
    },
  ]),
  ...group('cookies', 'Memory', [
    {
      id: 'cookies.days', label: 'Remember the choice for (days)',
      summary: 'How long the browser remembers a visitor’s answer before the banner asks again.',
      steps: ['Open Settings → Cookies & Privacy → Memory.', 'Type a number of days (1 to 395).', 'Press Save.'],
      tips: ['Browsers cap a cookie at about 13 months, so 395 is the most that is honoured. Regulators often suggest six months.'],
      keywords: ['expire', 'duration', 'how long', 'ask again', 'lifetime', 'days'],
    },
    {
      id: 'cookies.ask-again', label: 'Ask everyone again',
      summary: 'Raises the policy version so every visitor sees the banner again after you save. Use it after adding an analytics tool.',
      steps: ['Open Settings → Cookies & Privacy → Memory.', 'Press “Ask everyone again”.', 'Press Save.'],
      keywords: ['reset consent', 'policy version', 'new policy', 'reprompt', 'renew consent'],
    },
  ]),
];
