import {Alert} from 'react-native';
import {socialError, socialRequest} from '../../services/social.service';

export function reportContent(postId: string, commentId?: string) {
  const send = async (reason: 'spam' | 'abuse') => {
    try {
      await socialRequest('report', {
        targetType: commentId ? 'comment' : 'post',
        targetId: commentId ?? postId,
        postId,
        reason,
      });
      Alert.alert('신고를 접수했어요', '운영팀이 내용을 확인할게요.');
    } catch (error) {
      Alert.alert('신고를 보내지 못했어요', socialError(error));
    }
  };
  Alert.alert(commentId ? '댓글 신고' : '게시물 신고', '신고 사유를 골라 주세요.', [
    {text: '취소', style: 'cancel'},
    {text: '스팸·광고', onPress: () => send('spam')},
    {text: '괴롭힘·부적절한 콘텐츠', onPress: () => send('abuse')},
  ]);
}
