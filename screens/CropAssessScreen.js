import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ScrollView, Image, ActivityIndicator } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { ScreenHeader } from '../components/common';
import { styles, ui } from '../styles';

function BulletList({ title, items }) {
  if (!items?.length) return null;
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={ui.cardTitle}>{title}</Text>
      {items.map((line, i) => (
        <View key={i} style={ui.bullet}>
          <Ionicons name="checkmark-circle" size={16} color="#14532D" style={{ marginTop: 2 }} />
          <Text style={[ui.body, { flex: 1, marginTop: 0 }]}>{line}</Text>
        </View>
      ))}
    </View>
  );
}

export default function CropAssessScreen({ t, lang }) {
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');

  const handlePicked = (res) => {
    if (res.canceled || !res.assets?.[0]) return;
    const a = res.assets[0];
    setImage({ uri: a.uri, base64: a.base64, mime: a.mimeType || 'image/jpeg' });
    setResult(null);
    setError('');
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return setError(t.errCamera);
    handlePicked(await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.5, base64: true }));
  };

  const pickPhoto = async () => {
    handlePicked(await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.5, base64: true }));
  };

  const analyze = async () => {
    if (!image?.base64) return;
    setBusy(true);
    setError('');
    setResult(null);
    try {
      // The Edge Function holds the AI key and checks that you are signed in.
      const { data, error: fnErr } = await supabase.functions.invoke('crop-assess', {
        body: { imageBase64: image.base64, mediaType: image.mime, lang },
      });
      if (fnErr) throw fnErr;
      if (data?.error) throw new Error(data.error);
      setResult(data);
    } catch (e) {
      setError(t.errScan);
    } finally {
      setBusy(false);
    }
  };

  const statusLabel = result ? t[`st_${result.status}`] || t.st_uncertain : '';

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title={t.scanTitle} sub={t.scanSub} />
      <ScrollView contentContainerStyle={ui.page}>
        {image ? <Image source={{ uri: image.uri }} style={ui.preview} resizeMode="cover" /> : null}

        <View style={ui.row}>
          <TouchableOpacity style={ui.outlineBtn} onPress={takePhoto}>
            <Ionicons name="camera-outline" size={20} color="#14532D" />
            <Text style={ui.outlineText}>{t.takePhoto}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={ui.outlineBtn} onPress={pickPhoto}>
            <Ionicons name="images-outline" size={20} color="#14532D" />
            <Text style={ui.outlineText}>{t.pickPhoto}</Text>
          </TouchableOpacity>
        </View>

        {image && (
          <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.7 }]} onPress={analyze} disabled={busy}>
            {busy ? (
              <>
                <ActivityIndicator color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>{t.analyzing}</Text>
              </>
            ) : (
              <>
                <Ionicons name="scan-outline" size={18} color="#FFFFFF" />
                <Text style={styles.primaryBtnText}>{t.analyze}</Text>
              </>
            )}
          </TouchableOpacity>
        )}

        {!!error && <Text style={[styles.errorText, { marginTop: 10 }]}>{error}</Text>}

        {result && (
          <View style={[ui.card, { marginTop: 16 }]}>
            {result.is_plant === false ? (
              <Text style={ui.body}>{t.notPlant}</Text>
            ) : (
              <>
                <View style={ui.badge}>
                  <Text style={ui.badgeText}>{statusLabel}</Text>
                </View>
                {!!result.crop && <Text style={ui.body}>{t.resCrop}: {result.crop}</Text>}
                {!!result.issue && <Text style={[ui.cardTitle, { marginTop: 8 }]}>{t.resIssue}: {result.issue}</Text>}
                {typeof result.confidence === 'number' && (
                  <Text style={ui.muted}>{t.resConfidence}: {Math.round(result.confidence)}%</Text>
                )}
                <BulletList title={t.resSymptoms} items={result.symptoms} />
                <BulletList title={t.resTreatment} items={result.treatment} />
                <BulletList title={t.resPrevention} items={result.prevention} />
                {result.see_expert && <Text style={[ui.okText, { color: '#B45309' }]}>{t.seeExpert}</Text>}
              </>
            )}
            <Text style={[ui.muted, { marginTop: 12 }]}>{t.disclaimer}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
