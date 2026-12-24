import { clean, fail, isHttpUrl, listOf, oneLine } from '../lib/util.js';

/** The questions people can tap in a new chat, and what they see after typing a slash. */
const GREETING = {
  prompts: ['Browse products', 'Track my order', 'Talk to a person'],
  commands: [
    { name: 'menu', description: 'See what we can do for you' },
    { name: 'shop', description: 'Browse our products' },
    { name: 'orders', description: 'Track your order' },
    { name: 'person', description: 'Talk to a person' },
  ],
};

/** What customers see when they tap the shop's name in WhatsApp. It can be filled in before a number is connected. */
export function profileService({ api, live, practice, settings, media, emit, log }) {
  async function sendPhoto(client, id) {
    const { bytes, mime, filename } = await media.read(id);
    await client.saveProfile({ profile_picture_handle: await client.sampleHandle(bytes, mime, filename ?? 'photo.jpg') });
  }

  return {
    get: async () => ({ ...(await api().profile()), photo: settings.get('whatsapp').profilePhoto || null }),

    async save(input) {
      const fields = {
        about: oneLine(input.about, 139),
        description: clean(input.description, 512),
        address: clean(input.address, 256),
        email: oneLine(input.email, 128),
        websites: listOf(input.websites).map((site) => oneLine(site, 256)).filter(Boolean).slice(0, 2),
      };
      if (fields.websites.some((site) => !isHttpUrl(site))) fail('Start the website address with https://');
      if (input.vertical) fields.vertical = input.vertical;
      if (!fields.about) {
        if ((await api().profile()).about) fail('WhatsApp does not allow an empty status line. Write a few words.');
        delete fields.about;
      }
      await api().saveProfile(fields);
      emit('settings.changed', { section: 'profile' });
    },

    async savePhoto(id) {
      await sendPhoto(api(), id);
      settings.save('whatsapp', { profilePhoto: id });
    },

    async greet() {
      await api().setGreeting(GREETING);
      settings.save('whatsapp', { greeting: true });
    },

    /** A number that was just connected gets what was prepared here. What WhatsApp already shows stays as it is. */
    async bring() {
      const { profilePhoto, greeting, catalogId } = settings.get('whatsapp');
      const theirs = await live.profile();
      const isEmpty = (value) => !value?.length || value === 'UNDEFINED';
      const steps = [
        async () => {
          const ours = Object.entries(await practice.profile()).filter(([key, value]) => key !== 'profile_picture_handle' && !isEmpty(value) && isEmpty(theirs[key]));
          if (ours.length) await live.saveProfile(Object.fromEntries(ours));
        },
        profilePhoto && !theirs.profile_picture_url && (() => sendPhoto(live, profilePhoto)),
        greeting && (() => live.setGreeting(GREETING)),
        catalogId && (() => live.setShop({ cart: true, visible: true })),
      ];
      // One that fails must not hold up the others. All of them can be done again in Settings.
      for (const step of steps.filter(Boolean)) await step().catch((error) => log.warn(`Not copied to WhatsApp: ${error.message}`));
    },
  };
}
