import React, { useCallback, useEffect, useState } from 'react';
import { SafeAreaView, View, TouchableOpacity, Text, ActivityIndicator } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './lib/supabase';
import { getCopy } from './copy';
import { styles, ui } from './styles';
import AuthScreen from './screens/AuthScreen';
import HomeScreen from './screens/HomeScreen';
import CropAssessScreen from './screens/CropAssessScreen';
import NewsScreen from './screens/NewsScreen';
import ProfileScreen from './screens/ProfileScreen';
import AdminScreen from './screens/AdminScreen';

export default function App() {
  const [lang, setLang] = useState('en');
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState('home');

  const t = getCopy(lang);

  // remember language
  useEffect(() => {
    AsyncStorage.getItem('lang').then((v) => { if (v === 'en' || v === 'bn') setLang(v); });
  }, []);
  const changeLang = (l) => {
    setLang(l);
    AsyncStorage.setItem('lang', l);
  };

  const loadProfile = useCallback(async (userId) => {
    const { data } = await supabase.from('profiles').select('*').eq('id', userId).single();
    setProfile(data || null);
  }, []);

  // session handling (stays signed in after app restart)
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      setSession(data.session);
      if (data.session) await loadProfile(data.session.user.id);
      setBooting(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      if (s) setTimeout(() => loadProfile(s.user.id), 0); // avoid calling supabase inside the callback
      else { setProfile(null); setTab('home'); }
    });
    return () => sub.subscription.unsubscribe();
  }, [loadProfile]);

  if (booting) {
    return <View style={ui.center}><ActivityIndicator color="#14532D" /></View>;
  }
  if (!session) {
    return <AuthScreen t={t} lang={lang} setLang={changeLang} />;
  }
  if (!profile) {
    return <View style={ui.center}><ActivityIndicator color="#14532D" /></View>;
  }

  const tabs = [
    { id: 'home', icon: 'home-outline', label: t.tabHome },
    { id: 'crop', icon: 'scan-outline', label: t.tabScan },
    { id: 'news', icon: 'newspaper-outline', label: t.tabNews },
    { id: 'profile', icon: 'person-outline', label: t.tabProfile },
  ];
  if (profile.role === 'admin') {
    tabs.push({ id: 'admin', icon: 'shield-checkmark-outline', label: t.tabAdmin });
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={{ flex: 1 }}>
        {tab === 'home' && <HomeScreen t={t} lang={lang} setLang={changeLang} profile={profile} onNavigate={setTab} />}
        {tab === 'crop' && <CropAssessScreen t={t} lang={lang} />}
        {tab === 'news' && <NewsScreen t={t} lang={lang} />}
        {tab === 'profile' && (
          <ProfileScreen
            t={t} lang={lang} setLang={changeLang} profile={profile}
            onUpdated={setProfile} onLogout={() => supabase.auth.signOut()}
          />
        )}
        {tab === 'admin' && <AdminScreen t={t} lang={lang} profile={profile} />}
      </View>

      <View style={ui.tabBar}>
        {tabs.map((tb) => {
          const active = tab === tb.id;
          return (
            <TouchableOpacity key={tb.id} style={ui.tabItem} onPress={() => setTab(tb.id)}>
              <Ionicons name={tb.icon} size={22} color={active ? '#14532D' : '#7A8C7D'} />
              <Text style={[ui.tabLabel, active && ui.tabLabelActive]}>{tb.label}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}
