const { withMainApplication } = require('expo/config-plugins');

/**
 * React Native's Android HTTP client has no timeouts, so after a network drop every request waits on the dead pooled
 * connection until the app is restarted. The HTTP/2 ping finds a dead connection in 10-20 s and drops it from the pool.
 * - The ping stays well under the API's 30 s refresh-token reuse grace (REFRESH_REUSE_GRACE_MS), so a repeated refresh
 *   does not sign the user out.
 * - The read timeout covers HTTP/1.1, which has no ping. It is long because a sleeping staging API needs about a minute.
 * The builder must be React Native's own: expo/fetch casts its cookie jar.
 */
const SNIPPET = `
    com.facebook.react.modules.network.OkHttpClientProvider.setOkHttpClientFactory {
      com.facebook.react.modules.network.OkHttpClientProvider.createClientBuilder(applicationContext)
        .pingInterval(10, java.util.concurrent.TimeUnit.SECONDS)
        .connectTimeout(20, java.util.concurrent.TimeUnit.SECONDS)
        .writeTimeout(30, java.util.concurrent.TimeUnit.SECONDS)
        .readTimeout(90, java.util.concurrent.TimeUnit.SECONDS)
        .build()
    }`;
const ANCHOR = /override fun onCreate\(\) \{\s*super\.onCreate\(\)/;

function addNetworkTimeouts(source) {
  if (source.includes('setOkHttpClientFactory')) return source;
  if (!ANCHOR.test(source)) throw new Error('with-network-timeouts: onCreate not found in MainApplication.kt');
  return source.replace(ANCHOR, (m) => m + SNIPPET);
}

module.exports = (config) =>
  withMainApplication(config, (c) => {
    c.modResults.contents = addNetworkTimeouts(c.modResults.contents);
    return c;
  });
