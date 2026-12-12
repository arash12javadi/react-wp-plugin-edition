import { group } from './types';

/** Settings → Integrations, Translations, Roles, Backup and Advanced. */
export const platformEntries = [
  ...group('integrations', 'AI', [
    {
      id: 'integrations.ai-provider', label: 'AI provider',
      summary: 'The AI service the site uses for text generation. It runs on the server, so the key never reaches a visitor’s browser.',
      steps: ['Create an account and an API key with the provider you prefer.', 'Open Settings → Integrations → AI.', 'Choose the provider.', 'Optionally fill in the model, enter the API key, then save the card.', 'Use the test button on the card to check it works.'],
      keywords: ['openai', 'anthropic', 'claude', 'gpt', 'chatgpt', 'gemini', 'artificial intelligence', 'assistant', 'llm', 'chatbot'],
    },
    {
      id: 'integrations.ai-base-url', label: 'AI Base URL',
      summary: 'The API address of an OpenAI-compatible AI service, shown when you choose the custom provider. Groq, Mistral, DeepSeek, OpenRouter, Together, xAI, Perplexity, Ollama and LM Studio all work this way.',
      steps: ['Open Settings → Integrations → AI and choose the custom (OpenAI-compatible) provider.', 'Paste the API root the service documents, up to but not including `/chat/completions`, for example `https://api.groq.com/openai/v1`.', 'Enter the model name and API key, then save the card.'],
      keywords: ['endpoint', 'api url', 'openrouter', 'ollama', 'local model', 'self-hosted', 'compatible'],
    },
    {
      id: 'integrations.ai-model', label: 'AI Model',
      summary: 'The exact model name the site asks the provider for. Larger models answer better but cost more. Leave it empty to use the provider’s own default; a custom provider has no default.',
      steps: ['Open Settings → Integrations → AI.', 'Type or choose a model name from your provider’s list.', 'Save the card.'],
      keywords: ['gpt', 'claude model', 'gemini model', 'model name', 'cost', 'quality'],
    },
    {
      id: 'integrations.ai-key', label: 'AI API Key',
      summary: 'The secret key that lets this site use your AI account and be billed by it.',
      steps: ['Create a key in your AI provider’s dashboard.', 'Open Settings → Integrations → AI.', 'Paste it into API Key and save the card.'],
      tips: ['It is stored sealed on the server and never shown again; typing a new one replaces it.', 'Keep an eye on the provider’s usage limits to avoid surprise bills.'],
      keywords: ['secret', 'token', 'credentials', 'password', 'api key', 'billing', 'openai key', 'anthropic key'],
    },
  ]),
  ...group('integrations', 'Media & storage', [
    {
      id: 'integrations.media-provider', label: 'Active media provider',
      summary: 'Where new uploads are sent: Cloudinary, ImageKit or an S3-compatible bucket such as Cloudflare R2. The Media Library follows this choice.',
      steps: ['Create an account with the storage service.', 'Open Settings → Integrations → Media & storage.', 'Choose the provider under “Active provider”.', 'Fill in its credentials (next entries) and save the card.', 'Upload a test file in the Media Library.'],
      tips: ['Files already uploaded stay where they are; only new uploads use the new provider.'],
      keywords: ['cloudinary', 'imagekit', 's3', 'r2', 'cloudflare', 'cdn', 'file storage', 'uploads', 'images', 'bucket', 'backblaze', 'minio'],
    },
    {
      id: 'integrations.cloudinary', label: 'Cloudinary credentials',
      summary: 'Cloud Name, Unsigned Upload Preset, API Key and API Secret for Cloudinary.',
      steps: ['In Cloudinary open the dashboard and copy the Cloud Name.', 'Open Settings → Upload → Upload presets in Cloudinary and create a preset with Signing mode set to Unsigned.', 'Copy the API Key and API Secret from Product Environment Credentials (needed to delete files).', 'Enter all four under Settings → Integrations → Media & storage and save the card.'],
      tips: ['The API Secret is stored sealed and never shown again.', 'For a hard upload limit, restrict the upload preset in Cloudinary too.'],
      keywords: ['cloud name', 'upload preset', 'unsigned', 'api secret', 'image hosting'],
    },
    {
      id: 'integrations.imagekit', label: 'ImageKit credentials',
      summary: 'URL Endpoint, Public Key and Private Key for ImageKit.',
      steps: ['In ImageKit open Developer options.', 'Copy the URL Endpoint (like `https://ik.imagekit.io/your_id`), the Public Key and the Private Key.', 'Enter them under Settings → Integrations → Media & storage and save the card.'],
      tips: ['The Private Key is stored sealed and never shown again.'],
      keywords: ['url endpoint', 'public key', 'private key', 'image cdn'],
    },
    {
      id: 'integrations.s3', label: 'S3-compatible storage credentials',
      summary: 'Bucket name, region, access key and secret, plus an optional custom endpoint and public base address, for Amazon S3, Cloudflare R2, Backblaze B2 or MinIO.',
      steps: ['Create a bucket and an access key with your storage service.', 'Open Settings → Integrations → Media & storage and choose the S3 provider.', 'Fill in Bucket Name, Region (use `auto` for Cloudflare R2), Access Key ID and Secret Access Key.', 'For R2, MinIO and B2 also fill in Custom Endpoint URL; add Public Base URL if the bucket is not public.', 'Save the card and upload a test file.'],
      tips: ['AWS S3 itself does not need the custom endpoint.', 'The secret key is stored sealed and never shown again.'],
      keywords: ['bucket', 'region', 'access key', 'secret key', 'aws', 'amazon', 'r2', 'custom endpoint', 'public url'],
    },
  ]),
  ...group('integrations', 'Email', [
    {
      id: 'integrations.email-provider', label: 'Email service provider',
      summary: 'The service the site uses to send email: SMTP, or a mail API. Needed for account emails sent by this site, form notifications and test emails.',
      steps: ['Choose a provider and verify your sending domain or address with them.', 'Open Settings → Integrations → Email.', 'Choose the provider.', 'Fill in the credentials (SMTP host, port, username, password, or an API key).', 'Set From Email and From Name, save the card, then send a test email.'],
      tips: ['Mail services only accept verified senders; an unverified From address is refused.'],
      keywords: ['smtp', 'mail server', 'sendgrid', 'mailgun', 'resend', 'postmark', 'gmail', 'ses', 'outgoing mail', 'transactional'],
    },
    {
      id: 'integrations.smtp', label: 'SMTP host, port, username and password',
      summary: 'The connection details of your SMTP server.',
      steps: ['Find the details in your mail provider’s documentation.', 'Enter the host (for example `smtp.example.com`) and port (587 for STARTTLS, 465 for implicit TLS).', 'Enter the username and password, then save the card.'],
      tips: ['The password is stored sealed and never shown again.', 'Gmail needs an app password, not your normal password.'],
      keywords: ['host', 'port', 'tls', 'ssl', 'starttls', '587', '465', 'mail password', 'login'],
    },
    {
      id: 'integrations.email-from', label: 'From Email and From Name',
      summary: 'The sender address and name recipients see.',
      steps: ['Open Settings → Integrations → Email.', 'Enter an address your provider has verified, and the name to show beside it.', 'Save the card.'],
      tips: ['An address or domain the provider has not verified is refused.'],
      keywords: ['sender', 'reply address', 'noreply', 'from address', 'display name'],
    },
    {
      id: 'integrations.email-test', label: 'Send a test email to',
      summary: 'Sends a sample email so you can check that delivery works.',
      steps: ['Save your email settings first (the test uses the saved configuration).', 'Type your address in “Send a test email to”.', 'Press the test button and check your inbox and spam folder.'],
      keywords: ['test mail', 'check email works', 'deliverability', 'spam folder', 'verify'],
    },
  ]),
  ...group('integrations', 'GitHub and deployment', [
    {
      id: 'integrations.github', label: 'GitHub',
      summary: 'Publishes themes and plugins to a GitHub repository, and reads that repository’s release tags as this site’s update source.',
      steps: ['Open Settings → Integrations and find the GitHub card.', 'Follow the card to connect your GitHub account or token.', 'Check that the card shows it is configured.'],
      tips: ['This card belongs to the platform owner; other administrators see a note that it is hidden.', 'Saved tokens are kept sealed on the server and never shown again.'],
      keywords: ['git', 'repository', 'repo', 'token', 'updates', 'oauth', 'version control', 'push'],
    },
    {
      id: 'integrations.deployment', label: 'GitHub & Vercel',
      summary: 'Connects this site to its own GitHub repository and Vercel project. Plugin installs and core updates are committed there, and Vercel deploys them.',
      steps: ['Open Settings → Integrations and find the GitHub & Vercel card.', 'Follow the card to link the repository and the Vercel project.', 'Check the status the card shows after the link.'],
      tips: ['This card belongs to the platform owner. The GitHub and Vercel deployment guide in the docs describes the whole flow.'],
      keywords: ['vercel', 'publish', 'go live', 'hosting', 'deploy hook', 'build', 'release', 'production'],
    },
  ]),

  ...group('translations', 'Strings', [
    {
      id: 'translations.search', label: 'Search strings',
      summary: 'Finds interface text by its key or by its wording, so you can reword or translate it.',
      steps: ['Open Settings → Translations.', 'Type part of the key or the text in Search.', 'Press a row to edit its translation.'],
      keywords: ['find text', 'translate', 'wording', 'rename button', 'change label', 'interface text'],
    },
    {
      id: 'translations.language', label: 'Translation language',
      summary: 'Which language you are editing translations for. Only languages the site offers appear.',
      steps: ['Add the language first under Settings → Languages.', 'Open Settings → Translations.', 'Choose it in Language.', 'Edit the strings and save each one.'],
      keywords: ['locale', 'persian', 'arabic', 'multilingual', 'add translation'],
    },
    {
      id: 'translations.filters', label: 'Group and Status filters',
      summary: 'Narrow the list to one group of strings, or to untranslated or edited ones, to find what still needs work.',
      steps: ['Open Settings → Translations.', 'Choose a Group and a Status (All, Untranslated, Edited here).', 'Work through the list.'],
      keywords: ['untranslated', 'missing translations', 'edited', 'filter', 'progress'],
    },
    {
      id: 'translations.discovery', label: 'Find untranslated text',
      summary: 'While on, the site records the texts visitors saw in a fallback language so they appear in the list as Untranslated.',
      steps: ['Open Settings → Translations → Find untranslated text.', 'Tick the box.', 'Browse the public site in the language you are translating.', 'Return here, translate the new rows, then untick the box.'],
      tips: ['Nothing visitors see changes. The database keeps at most 2,000 untranslated rows, so turn it off once you have what you need.'],
      keywords: ['missing strings', 'detect', 'discover', 'collect', 'untranslated keys', 'scan'],
    },
    {
      id: 'translations.import-export', label: 'Import and export translations',
      summary: 'Download the strings as a file for a translator, and import the finished file back.',
      steps: ['Open Settings → Translations and choose the language, group and status you want.', 'Press “Export JSON” or “Export CSV” to download the strings in view, or “Download all saved” for everything saved.', 'Send the file to your translator.', 'Press “Import JSON / CSV…”, choose the returned file, check the summary and press Import.'],
      keywords: ['json', 'csv', 'translator', 'upload translations', 'download translations', 'po file', 'bulk translate'],
    },
    {
      id: 'translations.add', label: 'Add translation',
      summary: 'Creates your own translatable string (a key and its text) for use in your pages and plugins.',
      steps: ['Open Settings → Translations and press “＋ Add translation”.', 'Fill in the key, the language and the text in the dialog.', 'Press Save.'],
      keywords: ['new string', 'custom text', 'key', 'create translation'],
    },
  ]),

  ...group('roles', 'Capabilities by role', [
    {
      id: 'roles.by-role', label: 'Capabilities by role',
      summary: 'Adds or removes abilities for a whole role, such as letting Contributors upload files or letting Editors manage plugins.',
      steps: ['Open Settings → Roles → Capabilities by role.', 'Choose the role.', 'Tick the capabilities it should have.', 'Press Save.'],
      tips: ['Grey capabilities come with the role and cannot be removed; blue ones were added here.', 'A capability you add is given to everyone with that role. Administrators and Super Admins already have every capability.', 'Only an Administrator or Super Admin can change them; the database refuses anyone else.'],
      keywords: ['permissions', 'access', 'who can', 'editor', 'author', 'contributor', 'subscriber', 'shop manager', 'allow upload', 'restrict'],
    },
  ]),
  ...group('roles', 'Capabilities for one person', [
    {
      id: 'roles.by-person', label: 'Capabilities for one person',
      summary: 'Gives one person extra abilities on top of their role, without changing anyone else.',
      steps: ['Open Settings → Roles → Capabilities for one person.', 'Search for and select the person in the list.', 'Add the extra capabilities.'],
      tips: ['Changing someone’s role itself is done under Users.'],
      keywords: ['permissions', 'exception', 'individual', 'one user', 'special access', 'grant'],
    },
  ]),

  ...group('backup', 'Export', [
    {
      id: 'backup.export', label: 'Export backup',
      summary: 'Downloads the whole site as one .zip file: pages and posts, menus, settings, comments, media, shop data, page builder layouts, form entries, user profiles and roles.',
      steps: ['Open Settings → Backup → Export.', 'Decide whether to include media files.', 'Press “Export backup” and keep the file somewhere safe.'],
      tips: ['Passwords, server secrets, saved integration credentials and plugin code are never included; enter credentials again after restoring onto another site.', 'Make a backup before updates, plugin changes and before using Advanced → Reset.'],
      keywords: ['download', 'zip', 'save site', 'migrate', 'move site', 'copy site', 'disaster recovery', 'safety'],
    },
    {
      id: 'backup.include-media', label: 'Include media files',
      summary: 'Downloads each media file into the backup so it can be restored even if the media account is closed.',
      steps: ['Open Settings → Backup → Export.', 'Tick “Include media files”.', 'Press “Export backup”.'],
      tips: ['With it off, the backup keeps only the links, which work as long as the files stay where they are. A big library makes a big backup.'],
      keywords: ['images', 'cloudinary', 'imagekit', 'files', 'size', 'offline copy'],
    },
  ]),
  ...group('backup', 'Back up one area', [
    {
      id: 'backup.areas', label: 'Back up one area',
      summary: 'Backs up or restores one part of the site (for example only the shop, or only settings) without touching the rest.',
      steps: ['Open Settings → Backup → Back up one area.', 'Tick “Add the media files…” if you want a safe copy of the files too.', 'Press Download beside the area you want, or “Download every area as separate files (one .zip)”.', 'To restore one area later, use “Choose backup file” and “Restore backup” under Import with that area’s file.'],
      tips: ['Restoring an area file replaces only the tables in it and writes only its settings, so you can roll back the shop without touching pages. Plugin areas need that plugin installed and active first.', 'The all-areas ZIP cannot be restored in one step: unpack it and restore the files you need.', 'The full backup stays the one file that holds everything. Credentials and passwords are never included in any area.'],
      keywords: ['partial backup', 'shop backup', 'settings only', 'selective', 'restore shop', 'section'],
    },
  ]),
  ...group('backup', 'Import', [
    {
      id: 'backup.import', label: 'Import (restore a backup)',
      summary: 'Restores a backup onto this site: the same site, or a fresh installation somewhere else.',
      steps: ['Export a fresh backup of this site first if you may want its current content back.', 'Open Settings → Backup → Import and press “Choose backup file”.', 'Read the summary of what the file contains.', 'If it holds media files, decide whether to upload them to this site’s media account (set that up under Settings → Integrations first).', 'Press “Restore backup”, then “Reload admin” when it finishes.'],
      tips: ['Everything on the site is replaced in a single step: if anything fails, nothing is changed.', 'Accounts are not replaced. People in the backup are matched to accounts here by email; content from people with no account is kept without an author, and your own role is never changed.', 'Credentials are never in a backup; enter them again afterwards.'],
      keywords: ['restore', 'upload backup', 'recover', 'migrate', 'move site', 'load backup', 'roll back'],
    },
  ]),

  ...group('advanced', 'Reset Website', [
    {
      id: 'advanced.reset', label: 'Reset Website',
      summary: 'Erases the site’s content and settings and returns it to the first Setup Wizard. Permanent.',
      steps: ['Export a backup under Settings → Backup first.', 'Open Settings → Advanced and press “Reset this website…”.', 'Tick the acknowledgement box, choose whether to also delete uploaded files from Cloudinary, type `RESET`, and enter your administrator password.', 'Enter the Supabase database password only if the screen asks for it.', 'Press the final reset button.'],
      tips: ['Only Administrators and Super Admins can do this, and the server checks again.', 'Files at Cloudinary are only deleted if you tick the box; other folders and other sites are never touched.', 'The database password is the one in Supabase → Project Settings → Database, not your Supabase account password.'],
      keywords: ['wipe', 'delete everything', 'start over', 'factory reset', 'clean install', 'erase site', 'danger', 'setup wizard'],
    },
  ]),
];
