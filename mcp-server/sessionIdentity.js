function createSessionIdentity({ store, authService, sessionToken }) {
  return async function resolveUser() {
    if (typeof sessionToken !== 'string' || !sessionToken.trim()) {
      return null;
    }

    const session = await new Promise((resolve, reject) => {
      store.get(sessionToken, (error, value) => {
        if (error) reject(error);
        else resolve(value);
      });
    });

    if (!Number.isSafeInteger(session?.userId) || session.userId <= 0) {
      return null;
    }

    try {
      return await authService.getUserById(session.userId);
    } catch (error) {
      if (error.message === 'User not found') return null;
      throw error;
    }
  };
}

module.exports = { createSessionIdentity };
