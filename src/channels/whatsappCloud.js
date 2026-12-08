// Jalur WhatsApp Cloud API resmi dari Meta.
// Dokumentasi: https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages

export function createCloudSender({ token, phoneNumberId, version = 'v26.0', fetchImpl = fetch }) {
  const url = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;

  async function post(body) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', ...body }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`WhatsApp API ${res.status}: ${detail.slice(0, 300)}`);
    }
    return res.json();
  }

  return {
    sendText: (to, text) => post({ to, type: 'text', text: { body: text, preview_url: false } }),
    sendTemplate: (to, name, lang = 'id') =>
      post({ to, type: 'template', template: { name, language: { code: lang } } }),
  };
}

// Ambil pesan masuk dari body webhook. Pesan non-teks (gambar, dll.) diberi
// teks pengganti supaya alur tetap jalan (mis. bukti transfer berupa foto).
export function parseWebhook(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      const names = Object.fromEntries((value.contacts || []).map((c) => [c.wa_id, c.profile?.name]));
      for (const m of value.messages || []) {
        let text;
        if (m.type === 'text') text = m.text?.body;
        else if (m.type === 'button') text = m.button?.text;
        else if (m.type === 'interactive') text = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title;
        else if (m.type === 'image' || m.type === 'document') text = m[m.type]?.caption || 'bukti';
        else text = `[${m.type}]`;
        out.push({
          id: m.id,
          from: m.from,
          text: text || '',
          profileName: names[m.from] || null,
          now: m.timestamp ? Number(m.timestamp) * 1000 : Date.now(),
        });
      }
    }
  }
  return out;
}
