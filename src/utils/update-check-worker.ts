import { fetchLatestVersion, writeUpdateCache } from './update-notifier';

/** Runs detached from the command: records the latest release for the next notice. */
const file = process.argv[2];
if (file) {
  fetchLatestVersion(5000).then(
    (latest) => writeUpdateCache(file, { checkedAt: Date.now(), latest }),
    () => undefined,
  );
}
