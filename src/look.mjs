// "Worth checking": big things debris will not erase, with what they are and how to shrink them properly.
// [area name, path in home, what it is, what to do]
export const LOOK = [
  ['Docker Desktop disk', 'Library/Containers/com.docker.docker/Data/vms', 'One file that holds all Docker images, containers and volumes.', 'Never erase it by hand: your databases are inside. Remove images in the Docker area, and the file shrinks by itself.'],
  ['OrbStack disk', '.orbstack/data', 'All OrbStack images, containers and volumes.', 'Remove what you do not need inside OrbStack.'],
  ['Colima and Lima machines', '.colima', 'Virtual machines for containers.', 'List them with "colima list". Deleting one removes its volumes too.'],
  ['Lima machines', '.lima', 'Virtual machines.', 'List them with "limactl list".'],
  ['Parallels machines', 'Parallels', 'Whole virtual computers with their files.', 'Remove unused ones inside Parallels.'],
  ['UTM machines', 'Library/Containers/com.utmapp.UTM/Data/Documents', 'Whole virtual computers with their files.', 'Remove unused ones inside UTM.'],
  ['Ollama models', '.ollama/models', 'Downloaded AI models.', 'See them with "ollama list" and remove one with "ollama rm NAME".'],
  ['LM Studio models', '.lmstudio/models', 'Downloaded AI models.', 'Remove the ones you do not use inside LM Studio.'],
  ['LM Studio models (older location)', '.cache/lm-studio/models', 'Downloaded AI models.', 'Remove the ones you do not use inside LM Studio.'],
  ['Claude Code history', '.claude/projects', 'Your Claude Code conversations.', 'Keep it unless you are sure. debris never erases chat history.'],
  ['Codex history', '.codex/sessions', 'Your Codex conversations.', 'Keep it unless you are sure. debris never erases chat history.'],
  ['Downloads', 'Downloads', 'Everything you have downloaded.', 'Sort by size in Finder. Old installers are listed separately under Trash & pileups.'],
  ['Movies', 'Movies', 'Videos, and Final Cut, iMovie or CapCut projects.', 'In video editors, delete generated render files before touching the project.'],
  ['Photos and pictures', 'Pictures', 'Usually your Photos library.', 'Turn on "Optimize Mac Storage" in Photos instead of deleting files.'],
  ['Messages', 'Library/Messages', 'Your messages with photos and videos.', 'Review large attachments in System Settings, General, Storage, Messages.'],
  ['Mail', 'Library/Mail', 'Downloaded mail and attachments.', 'Remove large mails inside the Mail app.'],
  ['iCloud Drive', 'Library/Mobile Documents', 'Files synced with iCloud.', 'In Finder choose "Remove Download". Deleting a file here deletes it on all your devices.'],
  ['Conda environments', 'miniconda3', 'Python installations and environments.', 'Try "conda clean --all" first.'],
  ['Node versions (nvm)', '.nvm/versions', 'Every Node version you installed.', 'Remove old ones with "nvm uninstall VERSION".'],
  ['Rust toolchains', '.rustup/toolchains', 'Installed Rust compilers.', 'Remove old ones with "rustup toolchain uninstall NAME".'],
  ['Android SDK', 'Library/Android/sdk', 'Android build tools, platforms and NDKs.', 'Remove old versions in the Android Studio SDK Manager.'],
  ['Steam games', 'Library/Application Support/Steam', 'Installed games.', 'Uninstall games inside Steam.'],
];
export const APP_DATA = 'What this app has stored: settings, projects or downloads. It may not be possible to rebuild.';
