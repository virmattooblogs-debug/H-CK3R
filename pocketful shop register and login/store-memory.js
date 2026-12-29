// Keeps everything in memory. Used by the tests and the local test server; nothing survives a restart.
const copy = value => structuredClone(value);

function memoryStore() {
  const users = new Map(), byEmail = new Map(), sessions = new Map(), resets = new Map(), products = new Map();

  return {
    async userByEmail(email) {
      const id = byEmail.get(email);
      return id ? copy(users.get(id)) : null;
    },
    async userById(id) {
      const user = users.get(id);
      return user ? copy(user) : null;
    },
    async createUser(user) {
      if (byEmail.has(user.email)) return false;
      users.set(user.id, copy(user));
      byEmail.set(user.email, user.id);
      return true;
    },
    async updateUser(id, patch) {
      Object.assign(users.get(id), copy(patch));
    },
    async setRole(email, role) {
      const id = byEmail.get(email);
      if (!id) return 0;
      users.get(id).role = role;
      return 1;
    },

    async putSession(hash, userId, seen) {
      sessions.set(hash, { userId, seen });
    },
    async sessionUser(hash, notBefore) {
      const session = sessions.get(hash);
      if (!session || session.seen < notBefore) return null;
      return copy(users.get(session.userId));
    },
    async touchSession(hash, seen) {
      const session = sessions.get(hash);
      if (session) session.seen = seen;
    },
    async deleteSession(hash) {
      sessions.delete(hash);
    },
    async deleteSessionsForUser(userId) {
      for (const [hash, session] of sessions) if (session.userId === userId) sessions.delete(hash);
    },

    async putReset(hash, userId, expires) {
      resets.set(hash, { userId, expires });
    },
    async getReset(hash, t) {
      const reset = resets.get(hash);
      return reset && reset.expires > t ? { ...reset } : null;
    },
    async deleteResetsForUser(userId) {
      for (const [hash, reset] of resets) if (reset.userId === userId) resets.delete(hash);
    },

    async listProducts() {
      return [...products.values()].sort((a, b) => a.pos - b.pos).map(p => copy(p.data));
    },
    async getProduct(id) {
      const product = products.get(id);
      return product ? copy(product.data) : null;
    },
    async createProduct(product) {
      if (products.has(product.id)) return false;
      const pos = Math.max(-1, ...[...products.values()].map(p => p.pos)) + 1;
      products.set(product.id, { pos, data: copy(product) });
      return true;
    },
    async updateProduct(product) {
      products.get(product.id).data = copy(product);
    },
    async deleteProduct(id) {
      return products.delete(id);
    }
  };
}

module.exports = { memoryStore };
