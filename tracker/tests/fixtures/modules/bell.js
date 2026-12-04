// A stand-in module (tests/modules.test.js): it adds an ability to a client and says so on /api/me.
export default { abilities: { client: ['bell.ring'] }, me: () => ({ bell: true }), name: 'not its file’s' };
