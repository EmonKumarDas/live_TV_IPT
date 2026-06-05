function scoreChannelMatch(channel, q) {
  const name = (channel.name || '').toLowerCase();
  const query = q.toLowerCase();
  
  if (name === query) return 100; // Exact name match
  if (name.startsWith(query)) return 80; // Starts with query
  if (name.includes(query)) return 60; // Contains full query phrase
  
  // Split query into terms
  const terms = query.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return 0;
  
  // Check if all terms are contained in the channel name
  const nameMatchesAll = terms.every(term => name.includes(term));
  if (nameMatchesAll) return 40;
  
  // Fallback: search in full text (name + group title)
  const searchText = channel.searchText || `${channel.name} ${channel.groupTitle}`.toLowerCase();
  const searchMatchesAll = terms.every(term => searchText.includes(term));
  if (searchMatchesAll) return 20;
  
  return 0; // No match
}

// Test channels
const testChannels = [
  { name: 'Live Sports', groupTitle: 'Sports' },
  { name: 'Willow', groupTitle: 'Sports' },
  { name: 'T Sports', groupTitle: 'Sports' },
  { name: 'T Sports HD', groupTitle: 'Sports' },
  { name: 'Star Sports 1 HD', groupTitle: 'Sports' },
  { name: 'Sony Sports Ten 1 HD', groupTitle: 'Sports' },
];

const query = 't sports';
const scored = testChannels.map(c => ({
  name: c.name,
  score: scoreChannelMatch(c, query)
})).filter(c => c.score > 0)
   .sort((a, b) => b.score - a.score);

console.log(scored);
