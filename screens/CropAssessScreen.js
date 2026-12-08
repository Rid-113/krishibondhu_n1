import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import {
  mapCropAssessError,
  normalizeCropAssessResponse,
  prepareCropAssessRequest,
} from '../lib/cropAssessHelpers';
import { Field, ScreenHeader } from '../components/common';
import { styles, ui } from '../styles';

function BulletList({ title, items }) {
  if (!Array.isArray(items) || items.length === 0) return null;
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={ui.cardTitle}>{title}</Text>
      {items.map((line, i) => (
        <View key={`${i}-${line}`} style={ui.bullet}>
          <Ionicons name="checkmark-circle" size={16} color="#14532D" style={{ marginTop: 2 }} />
          <Text style={[ui.body, { flex: 1, marginTop: 0 }]}>{line}</Text>
        </View>
      ))}
    </View>
  );
}

function getSeverityBadgeStyles(severity) {
  if (severity === 'high') {
    return { box: ui.severityHigh, text: ui.severityHighText };
  }
  if (severity === 'medium') {
    return { box: ui.severityMedium, text: ui.severityMediumText };
  }
  return { box: null, text: null };
}

export default function CropAssessScreen({ t, lang }) {
  const [crop, setCrop] = useState('');
  const [symptoms, setSymptoms] = useState('');
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});
  const [requestError, setRequestError] = useState(null);

  const inFlightRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const clearErrors = () => {
    setFieldErrors({});
    setRequestError(null);
  };

  const handlePicked = (res) => {
    if (res?.canceled || !res?.assets?.[0]) return;
    const asset = res.assets[0];
    setImage({
      uri: asset.uri,
      base64: asset.base64,
      mime: asset.mimeType || 'image/jpeg',
    });
    setResult(null);
    clearErrors();
  };

  const takePhoto = async () => {
    if (inFlightRef.current) return;
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!isMountedRef.current) return;
    if (!perm.granted) {
      setRequestError({ copyKey: 'errCamera', retryable: false });
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.5,
      base64: true,
    });
    if (!isMountedRef.current) return;
    handlePicked(picked);
  };

  const pickPhoto = async () => {
    if (inFlightRef.current) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.5,
      base64: true,
    });
    if (!isMountedRef.current) return;
    handlePicked(picked);
  };

  const removePhoto = () => {
    if (inFlightRef.current) return;
    setImage(null);
    setFieldErrors((prev) => ({ ...prev, image: undefined }));
    setRequestError(null);
  };

  const analyze = async () => {
    if (inFlightRef.current) return;

    const prepared = prepareCropAssessRequest({ crop, symptoms, image, lang });
    if (!prepared.valid) {
      setFieldErrors(prepared.errors);
      setRequestError(null);
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    setFieldErrors({});
    setRequestError(null);
    setResult(null);

    try {
      // The Edge Function holds the AI key and checks that you are signed in.
      const { data, error: fnErr } = await supabase.functions.invoke('crop-assess', {
        body: prepared.payload,
      });
      if (!isMountedRef.current) return;

      if (fnErr || data?.ok === false || data?.error) {
        const mapped = mapCropAssessError({ error: fnErr, data });
        setRequestError(mapped);
        return;
      }

      setResult(normalizeCropAssessResponse(data, lang));
    } catch (err) {
      if (!isMountedRef.current) return;
      setRequestError(mapCropAssessError({ error: err }));
    } finally {
      inFlightRef.current = false;
      if (isMountedRef.current) {
        setBusy(false);
      }
    }
  };

  const severityStyles = result ? getSeverityBadgeStyles(result.severity) : { box: null, text: null };
  const bannerMessage = requestError ? t[requestError.copyKey] || t.errScan : '';
  const generalError = fieldErrors.general ? t[fieldErrors.general] || t.errScan : '';

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title={t.scanTitle} sub={t.scanSub} />
      <ScrollView contentContainerStyle={ui.page} keyboardShouldPersistTaps="handled">
        <Field
          label={t.cropNameLabel}
          icon="leaf-outline"
          value={crop}
          onChangeText={(text) => {
            setCrop(text);
            if (fieldErrors.symptoms || requestError) clearErrors();
          }}
          placeholder={t.cropNamePlaceholder}
          editable={!busy}
        />

        <Text style={styles.inputLabel}>{t.symptomsLabel}</Text>
        <TextInput
          style={ui.textArea}
          multiline
          value={symptoms}
          onChangeText={(text) => {
            setSymptoms(text);
            if (fieldErrors.symptoms || requestError) clearErrors();
          }}
          placeholder={t.symptomsPlaceholder}
          placeholderTextColor="#7A8C7D"
          editable={!busy}
        />
        {!!fieldErrors.symptoms && (
          <Text style={styles.errorText}>{t[fieldErrors.symptoms] || t.errScan}</Text>
        )}

        {image ? (
          <View style={{ marginTop: 14 }}>
            <Image source={{ uri: image.uri }} style={ui.preview} resizeMode="cover" />
            <TouchableOpacity
              style={[ui.outlineBtn, { marginBottom: 10 }, busy && { opacity: 0.6 }]}
              onPress={removePhoto}
              disabled={busy}
            >
              <Ionicons name="trash-outline" size={18} color="#14532D" />
              <Text style={ui.outlineText}>{t.removePhoto}</Text>
            </TouchableOpacity>
          </View>
        ) : null}
        {!!fieldErrors.image && (
          <Text style={styles.errorText}>{t[fieldErrors.image] || t.errScan}</Text>
        )}

        <View style={[ui.row, { marginTop: 14 }]}>
          <TouchableOpacity
            style={[ui.outlineBtn, busy && { opacity: 0.6 }]}
            onPress={takePhoto}
            disabled={busy}
          >
            <Ionicons name="camera-outline" size={20} color="#14532D" />
            <Text style={ui.outlineText}>{t.takePhoto}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[ui.outlineBtn, busy && { opacity: 0.6 }]}
            onPress={pickPhoto}
            disabled={busy}
          >
            <Ionicons name="images-outline" size={20} color="#14532D" />
            <Text style={ui.outlineText}>{t.pickPhoto}</Text>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          style={[styles.primaryBtn, busy && { opacity: 0.7 }]}
          onPress={analyze}
          disabled={busy}
          accessibilityState={{ disabled: busy, busy }}
        >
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

        {!!generalError && <Text style={[styles.errorText, { marginTop: 10 }]}>{generalError}</Text>}

        {!!bannerMessage && (
          <View style={ui.errorBanner}>
            <View style={ui.row}>
              <Ionicons name="alert-circle-outline" size={20} color="#991B1B" />
              <Text style={ui.errorBannerText}>{bannerMessage}</Text>
            </View>
            {requestError?.retryable && (
              <TouchableOpacity
                style={[ui.retryBtn, busy && { opacity: 0.6 }]}
                onPress={analyze}
                disabled={busy}
              >
                <Ionicons name="refresh-outline" size={16} color="#FFFFFF" />
                <Text style={ui.retryBtnText}>{t.retry}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {result && (
          <View style={[ui.card, { marginTop: 16 }]}>
            {result.isPlant === false ? (
              <Text style={ui.body}>{t.notPlant}</Text>
            ) : (
              <>
                <View style={[ui.row, { flexWrap: 'wrap' }]}>
                  <View style={[ui.badge, severityStyles.box]}>
                    <Text style={[ui.badgeText, severityStyles.text]}>
                      {t.resSeverity}: {t[result.severityCopyKey] || result.severity}
                    </Text>
                  </View>
                  <View style={ui.badge}>
                    <Text style={ui.badgeText}>
                      {t[result.statusCopyKey] || t.st_uncertain}
                    </Text>
                  </View>
                </View>

                {!!result.crop && (
                  <Text style={ui.body}>
                    {t.resCrop}: {result.crop}
                  </Text>
                )}

                <Text style={[ui.cardTitle, { marginTop: 10 }]}>{t.resSummary}</Text>
                <Text style={ui.body}>{result.summary}</Text>

                {typeof result.confidence === 'number' && (
                  <Text style={ui.muted}>
                    {t.resConfidence}: {result.confidence}%
                  </Text>
                )}

                <BulletList title={t.resPossibleCauses} items={result.possibleCauses} />
                <BulletList title={t.resImmediateActions} items={result.immediateActions} />

                {result.seeExpert && (
                  <Text style={[ui.okText, { color: '#B45309' }]}>{t.seeExpert}</Text>
                )}
              </>
            )}
            <Text style={[ui.muted, { marginTop: 12 }]}>{result.disclaimer || t.disclaimer}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );
}
