import React, { useCallback, useEffect, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, Image, ActivityIndicator, Alert,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { decode } from 'base64-arraybuffer';
import { Ionicons } from '@expo/vector-icons';
import { supabase } from '../lib/supabase';
import { Field, ScreenHeader } from '../components/common';
import { styles, ui } from '../styles';

const BUCKET = 'news-images';
const MAX_PHOTOS = 4;

// public URL -> file path inside the bucket (needed to delete files)
const pathFromUrl = (url) => decodeURIComponent((url.split(`/${BUCKET}/`)[1] || '').split('?')[0]);

export default function AdminScreen({ t, lang, profile }) {
  const [section, setSection] = useState('users'); // users | news | manage
  const [users, setUsers] = useState([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [newsList, setNewsList] = useState([]);
  const [loadingNews, setLoadingNews] = useState(true);

  // form state (used for both publishing and editing)
  const [editingId, setEditingId] = useState(null);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [keptUrls, setKeptUrls] = useState([]);      // existing photos still attached
  const [originalUrls, setOriginalUrls] = useState([]); // photos the news had before editing
  const [photos, setPhotos] = useState([]);          // newly picked photos
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState({ text: '', error: false });

  // UI check only. The real protection is Row Level Security in the database:
  // a non-admin gets no rows and cannot insert/update/delete news or touch photos.
  const isAdmin = profile?.role === 'admin';
  const locale = lang === 'bn' ? 'bn-BD' : 'en-GB';

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    const { data } = await supabase
      .from('profiles')
      .select('id,username,full_name,district,email,phone,role,created_at')
      .order('created_at', { ascending: false });
    setUsers(data || []);
    setLoadingUsers(false);
  }, []);

  const loadNews = useCallback(async () => {
    setLoadingNews(true);
    const { data } = await supabase
      .from('news')
      .select('id,title,body,image_urls,created_at')
      .order('created_at', { ascending: false });
    setNewsList(data || []);
    setLoadingNews(false);
  }, []);

  useEffect(() => {
    if (isAdmin) { loadUsers(); loadNews(); }
  }, [isAdmin, loadUsers, loadNews]);

  if (!isAdmin) {
    return (
      <View style={ui.center}>
        <Ionicons name="lock-closed-outline" size={36} color="#14532D" />
        <Text style={ui.cardTitle}>{t.adminOnly}</Text>
      </View>
    );
  }

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setBody('');
    setKeptUrls([]);
    setOriginalUrls([]);
    setPhotos([]);
  };

  const startEdit = (n) => {
    setEditingId(n.id);
    setTitle(n.title);
    setBody(n.body);
    setKeptUrls(n.image_urls || []);
    setOriginalUrls(n.image_urls || []);
    setPhotos([]);
    setMsg({ text: '', error: false });
    setSection('news');
  };

  const cancelEdit = () => {
    resetForm();
    setMsg({ text: '', error: false });
    setSection('manage');
  };

  const pickPhotos = async () => {
    const room = MAX_PHOTOS - keptUrls.length - photos.length;
    if (room <= 0) return;
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsMultipleSelection: true,
      selectionLimit: room,
      quality: 0.6,
      base64: true,
    });
    if (!res.canceled) setPhotos((prev) => [...prev, ...res.assets].slice(0, MAX_PHOTOS - keptUrls.length));
  };

  const removeStorageFiles = async (urls) => {
    const paths = urls.map(pathFromUrl).filter(Boolean);
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths); // best effort
  };

  const submit = async () => {
    setMsg({ text: '', error: false });
    if (title.trim().length < 3 || body.trim().length < 3) {
      return setMsg({ text: t.errNews, error: true });
    }
    setBusy(true);
    try {
      const uploaded = [];
      for (let i = 0; i < photos.length; i++) {
        const path = `${Date.now()}_${i}.jpg`;
        const { error: upErr } = await supabase.storage
          .from(BUCKET)
          .upload(path, decode(photos[i].base64), { contentType: 'image/jpeg' });
        if (upErr) throw upErr;
        uploaded.push(supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
      }
      const finalUrls = [...keptUrls, ...uploaded];
      const payload = { title: title.trim(), body: body.trim(), image_urls: finalUrls };

      if (editingId) {
        const { error } = await supabase.from('news').update(payload).eq('id', editingId);
        if (error) throw error;
        // delete photos the admin removed while editing
        await removeStorageFiles(originalUrls.filter((u) => !keptUrls.includes(u)));
        setMsg({ text: t.updated, error: false });
      } else {
        const { error } = await supabase.from('news').insert(payload);
        if (error) throw error;
        setMsg({ text: t.published, error: false });
      }
      resetForm();
      loadNews();
      if (editingId) setSection('manage');
    } catch (e) {
      setMsg({ text: t.errPublish, error: true });
    } finally {
      setBusy(false);
    }
  };

  const confirmDelete = (n) => {
    Alert.alert(t.confirmDeleteTitle, t.confirmDeleteMsg, [
      { text: t.cancel, style: 'cancel' },
      {
        text: t.deleteBtn,
        style: 'destructive',
        onPress: async () => {
          const { error } = await supabase.from('news').delete().eq('id', n.id);
          if (error) return setMsg({ text: t.errDelete, error: true });
          await removeStorageFiles(n.image_urls || []);
          setMsg({ text: t.deleted, error: false });
          loadNews();
        },
      },
    ]);
  };

  const photoCount = keptUrls.length + photos.length;

  return (
    <View style={{ flex: 1 }}>
      <ScreenHeader title={t.adminTitle} sub={t.adminSub} />
      <ScrollView contentContainerStyle={ui.page} keyboardShouldPersistTaps="handled">
        <View style={styles.authTabBar}>
          {[['users', t.usersTab], ['news', editingId ? t.saveChanges : t.publishTab], ['manage', t.manageTab]].map(([id, label]) => (
            <TouchableOpacity
              key={id}
              style={[styles.authTab, section === id && styles.authTabActive]}
              onPress={() => { setSection(id); setMsg({ text: '', error: false }); }}
            >
              <Text style={[styles.authTabText, section === id && styles.authTabTextActive]} numberOfLines={1}>
                {label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        {section === 'users' && (
          loadingUsers ? (
            <ActivityIndicator color="#14532D" />
          ) : (
            <>
              <Text style={ui.cardTitle}>{t.usersCount}: {users.length}</Text>
              {users.length === 0 && <Text style={ui.muted}>{t.noUsers}</Text>}
              {users.map((u) => (
                <View key={u.id} style={[ui.card, { marginTop: 10 }]}>
                  <View style={styles.heroTopRow}>
                    <Text style={ui.cardTitle}>{u.full_name}</Text>
                    <View style={ui.badge}>
                      <Text style={ui.badgeText}>{u.role === 'admin' ? t.roleAdmin : t.roleUser}</Text>
                    </View>
                  </View>
                  <Text style={ui.muted}>@{u.username}</Text>
                  <Text style={ui.muted}>{u.email || u.phone || '-'}</Text>
                  {!!u.district && <Text style={ui.muted}>{u.district}</Text>}
                  <Text style={ui.muted}>{new Date(u.created_at).toLocaleDateString(locale)}</Text>
                </View>
              ))}
            </>
          )
        )}

        {section === 'news' && (
          <>
            {editingId && (
              <View style={[ui.badge, { marginBottom: 6, backgroundColor: '#FEF3C7' }]}>
                <Text style={[ui.badgeText, { color: '#451A03' }]}>{t.editingNews}</Text>
              </View>
            )}
            <Field label={t.newsHeadline} icon="create-outline" value={title} onChangeText={setTitle} maxLength={150} />
            <Text style={styles.inputLabel}>{t.newsBodyLabel}</Text>
            <TextInput
              style={ui.textArea}
              multiline
              value={body}
              onChangeText={setBody}
              maxLength={5000}
              placeholderTextColor="#7A8C7D"
            />

            {photoCount < MAX_PHOTOS && (
              <TouchableOpacity style={[ui.outlineBtn, { marginTop: 14, flex: 0 }]} onPress={pickPhotos}>
                <Ionicons name="images-outline" size={20} color="#14532D" />
                <Text style={ui.outlineText}>{t.addPhotos}</Text>
              </TouchableOpacity>
            )}

            {photoCount > 0 && (
              <ScrollView horizontal style={{ marginTop: 12 }}>
                {keptUrls.map((u) => (
                  <View key={u}>
                    <Image source={{ uri: u }} style={ui.thumb} />
                    <TouchableOpacity
                      style={{ position: 'absolute', top: -4, right: 4 }}
                      onPress={() => setKeptUrls((prev) => prev.filter((x) => x !== u))}
                    >
                      <Ionicons name="close-circle" size={22} color="#B91C1C" />
                    </TouchableOpacity>
                  </View>
                ))}
                {photos.map((p) => (
                  <View key={p.uri}>
                    <Image source={{ uri: p.uri }} style={ui.thumb} />
                    <TouchableOpacity
                      style={{ position: 'absolute', top: -4, right: 4 }}
                      onPress={() => setPhotos((prev) => prev.filter((x) => x.uri !== p.uri))}
                    >
                      <Ionicons name="close-circle" size={22} color="#B91C1C" />
                    </TouchableOpacity>
                  </View>
                ))}
              </ScrollView>
            )}

            {!!msg.text && (
              <Text style={msg.error ? [styles.errorText, { marginTop: 10 }] : ui.okText}>{msg.text}</Text>
            )}

            <TouchableOpacity style={[styles.primaryBtn, busy && { opacity: 0.7 }]} onPress={submit} disabled={busy}>
              {busy ? (
                <>
                  <ActivityIndicator color="#FFFFFF" />
                  <Text style={styles.primaryBtnText}>{t.publishing}</Text>
                </>
              ) : (
                <Text style={styles.primaryBtnText}>{editingId ? t.saveChanges : t.publish}</Text>
              )}
            </TouchableOpacity>

            {editingId && (
              <TouchableOpacity style={[ui.outlineBtn, { marginTop: 12, flex: 0 }]} onPress={cancelEdit}>
                <Text style={ui.outlineText}>{t.cancelEdit}</Text>
              </TouchableOpacity>
            )}
          </>
        )}

        {section === 'manage' && (
          loadingNews ? (
            <ActivityIndicator color="#14532D" />
          ) : (
            <>
              {!!msg.text && (
                <Text style={msg.error ? [styles.errorText, { marginBottom: 8 }] : [ui.okText, { marginBottom: 8, marginTop: 0 }]}>
                  {msg.text}
                </Text>
              )}
              {newsList.length === 0 && <Text style={ui.muted}>{t.noNewsAdmin}</Text>}
              {newsList.map((n) => (
                <View key={n.id} style={ui.card}>
                  {n.image_urls?.length > 0 && (
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                      {n.image_urls.map((u) => <Image key={u} source={{ uri: u }} style={ui.thumb} />)}
                    </ScrollView>
                  )}
                  <Text style={ui.cardTitle}>{n.title}</Text>
                  <Text style={ui.muted}>{new Date(n.created_at).toLocaleDateString(locale)}</Text>
                  <Text style={ui.body} numberOfLines={3}>{n.body}</Text>
                  <View style={[ui.row, { marginTop: 12 }]}>
                    <TouchableOpacity style={ui.outlineBtn} onPress={() => startEdit(n)}>
                      <Ionicons name="create-outline" size={18} color="#14532D" />
                      <Text style={ui.outlineText}>{t.editBtn}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity style={[ui.outlineBtn, { borderColor: '#B91C1C' }]} onPress={() => confirmDelete(n)}>
                      <Ionicons name="trash-outline" size={18} color="#B91C1C" />
                      <Text style={[ui.outlineText, { color: '#B91C1C' }]}>{t.deleteBtn}</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </>
          )
        )}
      </ScrollView>
    </View>
  );
}
