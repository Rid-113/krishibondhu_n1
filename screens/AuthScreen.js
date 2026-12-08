import React, { useState } from 'react';
import {
  SafeAreaView, View, Text, TouchableOpacity, ScrollView, ActivityIndicator,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import {
  isValidUsername, isValidPassword, parseContact, resolveIdentifier,
} from '../lib/validation';
import { LanguageToggle, Field } from '../components/common';
import { styles } from '../styles';

export default function AuthScreen({ t, lang, setLang }) {
  const [isSignUp, setIsSignUp] = useState(false);
  const [username, setUsername] = useState('');
  const [fullName, setFullName] = useState('');
  const [district, setDistrict] = useState('');
  const [contact, setContact] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [errors, setErrors] = useState({});
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const clearErr = (key) => setErrors((e) => ({ ...e, [key]: '', general: '' }));

  const switchMode = (mode) => {
    setIsSignUp(mode);
    setErrors({});
    setInfo('');
  };

  const submit = async () => {
    const e = {};
    const uname = username.trim();
    const contactInfo = parseContact(contact);

    if (isSignUp) {
      if (!isValidUsername(uname)) e.username = t.errUsername;
      if (!fullName.trim()) e.name = t.errName;
      if (!contactInfo) e.contact = t.errId;
      if (!isValidPassword(password)) e.pass = t.errPass;
      if (confirm !== password) e.match = t.errMatch;
    } else {
      if (!loginId.trim()) e.contact = t.errLoginId;
      if (!password) e.pass = t.errPassRequired;
    }
    setErrors(e);
    setInfo('');
    if (Object.keys(e).length) return;

    setBusy(true);
    try {
      if (isSignUp) {
        // 1) friendly duplicate check (server function)
        const { data: chk, error: chkErr } = await supabase.rpc('check_signup', {
          p_username: uname,
          p_email: contactInfo.email,
          p_phone: contactInfo.phone,
        });
        if (chkErr) throw chkErr;
        const taken = {};
        if (chk?.username_taken) taken.username = t.errUsernameTaken;
        if (chk?.contact_taken) taken.contact = t.errExists;
        if (Object.keys(taken).length) {
          setErrors(taken);
          return;
        }

        // 2) create the account; a database trigger creates the profile row
        const { data, error } = await supabase.auth.signUp({
          email: contactInfo.authEmail,
          password,
          options: {
            data: {
              username: uname,
              full_name: fullName.trim(),
              district: district.trim(),
              contact_email: contactInfo.email ?? '',
              phone: contactInfo.phone ?? '',
            },
          },
        });
        if (error) throw error;
        if (!data.session) setInfo(t.msgConfirmEmail); // only if email confirmation is ON
      } else {
        const { data: authEmail, error: lookupErr } = await supabase.rpc('get_login_email', {
          p_identifier: resolveIdentifier(loginId),
        });
        if (lookupErr) throw lookupErr;
        if (!authEmail) {
          setErrors({ contact: t.errNotFound });
          return;
        }
        const { error } = await supabase.auth.signInWithPassword({ email: authEmail, password });
        if (error) {
          setErrors({ pass: t.errWrongPass });
          return;
        }
      }
      // On success App.js reacts to the new session automatically.
    } catch (err) {
      setErrors({ general: err?.message || t.errGeneric });
    } finally {
      setBusy(false);
    }
  };

  const eye = (
    <TouchableOpacity onPress={() => setShowPass(!showPass)}>
      <Ionicons name={showPass ? 'eye-off-outline' : 'eye-outline'} size={20} color="#4B5E4E" />
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.loginScroll} keyboardShouldPersistTaps="handled">
        <View style={styles.loginHero}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroBadge}>
              <Text style={styles.heroBadgeText}>{t.badge}</Text>
            </View>
            <LanguageToggle lang={lang} setLang={setLang} />
          </View>
          <View style={styles.brandRow}>
            <View style={styles.brandIconBox}>
              <Ionicons name="leaf" size={28} color="#FFFFFF" />
            </View>
            <View>
              <Text style={styles.brandTitle}>{t.appName}</Text>
              <Text style={styles.brandTagline}>{t.tagline}</Text>
            </View>
          </View>
        </View>

        <View style={styles.loginCard}>
          <View style={styles.authTabBar}>
            {[[false, t.signInTab], [true, t.signUpTab]].map(([mode, label]) => (
              <TouchableOpacity
                key={label}
                style={[styles.authTab, isSignUp === mode && styles.authTabActive]}
                onPress={() => switchMode(mode)}
              >
                <Text style={[styles.authTabText, isSignUp === mode && styles.authTabTextActive]}>
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <Text style={styles.cardHeading}>{isSignUp ? t.signUpTitle : t.welcome}</Text>
          <Text style={styles.cardSub}>{isSignUp ? t.signUpSubtitle : t.subtitle}</Text>

          {isSignUp ? (
            <>
              <Field
                label={t.usernameLabel} icon="at-outline" placeholder={t.usernamePlaceholder}
                value={username} error={errors.username} autoCapitalize="none" autoCorrect={false}
                onChangeText={(v) => { setUsername(v); clearErr('username'); }}
              />
              <Field
                label={t.nameLabel} icon="person-outline" placeholder={t.namePlaceholder}
                value={fullName} error={errors.name}
                onChangeText={(v) => { setFullName(v); clearErr('name'); }}
              />
              <Field
                label={t.districtLabel} icon="location-outline" placeholder={t.districtPlaceholder}
                value={district} onChangeText={setDistrict}
              />
              <Field
                label={t.idLabel} icon="call-outline" placeholder={t.idPlaceholder}
                value={contact} error={errors.contact} autoCapitalize="none" autoCorrect={false}
                keyboardType="email-address"
                onChangeText={(v) => { setContact(v); clearErr('contact'); }}
              />
            </>
          ) : (
            <Field
              label={t.loginIdLabel} icon="person-outline" placeholder={t.loginIdPlaceholder}
              value={loginId} error={errors.contact} autoCapitalize="none" autoCorrect={false}
              onChangeText={(v) => { setLoginId(v); clearErr('contact'); }}
            />
          )}

          <Field
            label={t.passLabel} icon="lock-closed-outline" placeholder={t.passPlaceholder}
            value={password} error={errors.pass} secureTextEntry={!showPass}
            autoCapitalize="none" right={eye}
            onChangeText={(v) => { setPassword(v); clearErr('pass'); clearErr('match'); }}
          />

          {isSignUp && (
            <Field
              label={t.confirmPassLabel} icon="lock-closed-outline"
              placeholder={t.confirmPassPlaceholder} value={confirm} error={errors.match}
              secureTextEntry={!showPass} autoCapitalize="none"
              onChangeText={(v) => { setConfirm(v); clearErr('match'); }}
            />
          )}

          {!!errors.general && <Text style={styles.errorText}>{errors.general}</Text>}
          {!!info && <Text style={{ color: '#14532D', fontSize: 13, marginTop: 8 }}>{info}</Text>}

          <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.7 }]} onPress={submit} disabled={busy}>
            {busy ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Text style={styles.primaryBtnText}>{isSignUp ? t.createAccount : t.signIn}</Text>
                <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
              </>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={styles.switchLinkBtn} onPress={() => switchMode(!isSignUp)}>
            <Text style={styles.switchLinkText}>
              {isSignUp ? t.switchToSignIn : t.switchToSignUp}
            </Text>
          </TouchableOpacity>
          <Text style={styles.footerNote}>{t.footer}</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
