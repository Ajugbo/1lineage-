import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useAuth } from "../../src/auth/context";
import { colors, styles } from "../../src/ui";

type FeedComment = { id: string; postId: string; body: string; authorName: string; createdAt: string };
type FeedPost = {
  id: string;
  body: string;
  authorName: string;
  createdAt: string;
  comments: FeedComment[];
  myReaction?: string;
  reactionCount: number;
};

export default function FeedScreen() {
  const { familyId, request, user } = useAuth();
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [body, setBody] = useState("");
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);

  const loadFeed = useCallback(async () => {
    if (!familyId) return;
    const response = await request(`/families/${familyId}/posts`);
    if (!response.ok) throw new Error("Could not load the family feed");
    const data = (await response.json()) as {
      posts: { id: string; body: string; authorName: string; createdAt: string }[];
      comments: FeedComment[];
      reactions: { postId: string; userId: string; kind: string }[];
    };
    setPosts(
      data.posts.map((post) => {
        const postReactions = data.reactions.filter((reaction) => reaction.postId === post.id);
        const myReaction = postReactions.find((reaction) => reaction.userId === user?.id)?.kind;
        return {
          ...post,
          comments: data.comments.filter((comment) => comment.postId === post.id),
          reactionCount: postReactions.length,
          ...(myReaction ? { myReaction } : {}),
        };
      }),
    );
  }, [familyId, request, user?.id]);

  useEffect(() => {
    void loadFeed().catch((reason: unknown) =>
      setMessage(reason instanceof Error ? reason.message : "Could not load the family feed"),
    );
  }, [loadFeed]);

  async function createPost() {
    if (!familyId || !body.trim()) return;
    const response = await request(`/families/${familyId}/posts`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    if (!response.ok) {
      setMessage("Could not publish this post");
      return;
    }
    setBody("");
    await loadFeed();
  }

  async function addComment(postId: string) {
    if (!familyId) return;
    const comment = commentDrafts[postId]?.trim();
    if (!comment) return;
    const response = await request(`/families/${familyId}/posts/${postId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body: comment }),
    });
    if (!response.ok) {
      setMessage("Could not add this comment");
      return;
    }
    setCommentDrafts((drafts) => ({ ...drafts, [postId]: "" }));
    await loadFeed();
  }

  async function react(post: FeedPost) {
    if (!familyId) return;
    const response = await request(`/families/${familyId}/posts/${post.id}/reaction`, {
      method: post.myReaction ? "DELETE" : "PUT",
      ...(post.myReaction ? {} : { body: JSON.stringify({ kind: "like" }) }),
    });
    if (!response.ok) {
      setMessage("Could not update your reaction");
      return;
    }
    await loadFeed();
  }

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <View style={styles.content}>
        <Text style={styles.title}>Family feed</Text>
        {familyId ? (
          <>
            <View style={styles.card}>
              <TextInput
                accessibilityLabel="Write a family update"
                multiline
                placeholder="Share a family update..."
                value={body}
                onChangeText={setBody}
                style={[styles.input, { minHeight: 80, textAlignVertical: "top" }]}
              />
              <Pressable accessibilityRole="button" onPress={() => void createPost()} style={styles.button}>
                <Text style={styles.buttonText}>Post</Text>
              </Pressable>
            </View>
            {message ? <Text style={styles.error}>{message}</Text> : null}
            {posts.map((post) => (
              <View key={post.id} style={styles.card}>
                <Text style={{ color: colors.ink, fontWeight: "700" }}>{post.authorName}</Text>
                <Text style={styles.subtitle}>{new Date(post.createdAt).toLocaleString()}</Text>
                <Text style={{ color: colors.ink, fontSize: 16 }}>{post.body}</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <Pressable accessibilityRole="button" onPress={() => void react(post)} style={styles.secondaryButton}>
                    <Text style={styles.secondaryButtonText}>{post.myReaction ? "Unlike" : "Like"} · {post.reactionCount}</Text>
                  </Pressable>
                  <Text style={styles.subtitle}>{post.comments.length} comments</Text>
                </View>
                {post.comments.map((comment) => (
                  <View key={comment.id} style={{ borderLeftWidth: 2, borderLeftColor: colors.border, paddingLeft: 10 }}>
                    <Text style={{ color: colors.ink, fontWeight: "600" }}>{comment.authorName}</Text>
                    <Text style={styles.subtitle}>{comment.body}</Text>
                  </View>
                ))}
                <TextInput
                  accessibilityLabel={`Comment on ${post.authorName}'s post`}
                  placeholder="Write a comment..."
                  value={commentDrafts[post.id] ?? ""}
                  onChangeText={(text) => setCommentDrafts((drafts) => ({ ...drafts, [post.id]: text }))}
                  style={styles.input}
                />
                <Pressable accessibilityRole="button" onPress={() => void addComment(post.id)} style={styles.secondaryButton}>
                  <Text style={styles.secondaryButtonText}>Comment</Text>
                </Pressable>
              </View>
            ))}
          </>
        ) : (
          <Text style={styles.subtitle}>Your family feed will appear after you join a family.</Text>
        )}
      </View>
    </ScrollView>
  );
}
