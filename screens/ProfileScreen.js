import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { Field, ScreenHeader, LanguageToggle } from '../components/common';
import { styles, ui } from '../styles';

export default function ProfileScreen({ t, lang, setLang, profile, onUpdated, onLogout }) {
  const [fullName, setFullName] = useState(profile.full_name || '');
  const [district, setDistrict] = useState(profile.district || '');
  const [nameErr, setNameErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const save = async () => {
    setMsg('');
    if (!fullName.trim()) return setNameErr(t.errName);
    setNameErr('');
    setBusy(true);
    // Only full_name and district can be changed by the user (enforced in the database).
    const { data, error } = await supabase
      .from('profiles')
      .update({ full_name: fullName.trim(), district: district.trim() || null })
      .eq('id', profile.id)
      .select()
      .single();
    setBusy(false);
    if (error) return setMsg(t.errGeneric);
    onUpdated(data);
    setMsg(t.saved);
  };

  const contact = profile.email || profile.phone || '-';

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title={t.profileTitle} sub={t.profileSub} right={<LanguageToggle lang={lang} setLang={setLang} />} />
      <ScrollView contentContainerStyle={ui.page} keyboardShouldPersistTaps="handled">
        <View style={ui.card}>
          <Text style={ui.cardTitle}>@{profile.username}</Text>
          <View style={[ui.badge, { marginTop: 8 }]}>
            <Text style={ui.badgeText}>{profile.role === 'admin' ? t.roleAdmin : t.roleUser}</Text>
          </View>
          <Text style={ui.muted}>{t.contactLabel}: {contact}</Text>
          <Text style={ui.muted}>
            {t.memberSince}: {new Date(profile.created_at).toLocaleDateString(lang === 'bn' ? 'bn-BD' : 'en-GB')}
          </Text>
        </View>

        <Field label={t.nameLabel} icon="person-outline" value={fullName} error={nameErr}
          onChangeText={(v) => { setFullName(v); setNameErr(''); }} />
        <Field label={t.districtLabel} icon="location-outline" value={district} onChangeText={setDistrict} />

        {!!msg && <Text style={ui.okText}>{msg}</Text>}

        <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.7 }]} onPress={save} disabled={busy}>
          {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryBtnText}>{t.save}</Text>}
        </TouchableOpacity>

        <TouchableOpacity style={[ui.outlineBtn, { marginTop: 14, flex: 0 }]} onPress={onLogout}>
          <Ionicons name="log-out-outline" size={20} color="#14532D" />
          <Text style={ui.outlineText}>{t.logout}</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
}
