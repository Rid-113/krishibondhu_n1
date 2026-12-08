import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, ScrollView, Image, RefreshControl, ActivityIndicator } from 'react-native';
import { supabase } from '../lib/supabase';
import { ScreenHeader } from '../components/common';
import { ui } from '../styles';

export default function NewsScreen({ t, lang }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('news')
      .select('id,title,body,image_urls,created_at')
      .order('created_at', { ascending: false })
      .limit(50);
    if (!error) setItems(data || []);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title={t.newsTitle} sub={t.newsSub} />
      {loading ? (
        <View style={ui.center}><ActivityIndicator color="#14532D" /></View>
      ) : (
        <ScrollView
          contentContainerStyle={ui.page}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        >
          {items.length === 0 && <Text style={ui.muted}>{t.newsEmpty}</Text>}
          {items.map((n) => (
            <View key={n.id} style={ui.card}>
              {n.image_urls?.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                  {n.image_urls.map((u) => (
                    <Image key={u} source={{ uri: u }} style={ui.newsImg} resizeMode="cover" />
                  ))}
                </ScrollView>
              )}
              <Text style={ui.cardTitle}>{n.title}</Text>
              <Text style={ui.muted}>
                {new Date(n.created_at).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB')}
              </Text>
              <Text style={ui.body}>{n.body}</Text>
            </View>
          ))}
        </ScrollView>
      )}
    </View>
  );
}
