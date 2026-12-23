/*
 * Pictures of a page in, the same pictures as H.264 out: one for one, none held back for the next.
 * The ffmpeg command cannot do that. It keeps the last picture until another comes, and a page that
 * stands still sends no other. server/src/browser/film.ts runs one of these for each person who watches.
 *
 * in:  u32 length, a JPEG
 * out: u32 length, u8 whether it is a key frame, H.264 with start codes. Length 0: this one cannot be made.
 *
 * Numbers are little-endian. The first picture, and one of another size, is a key frame.
 */
#include <libavcodec/avcodec.h>
#include <libavutil/opt.h>
#include <stdio.h>
#include <string.h>

static AVCodecContext *encoder;
static int width, height;

static int whole(void *to, size_t n) { return fread(to, 1, n, stdin) == n; }

static int say(const uint8_t *data, uint32_t n, uint8_t key) {
	uint8_t head[5] = {n, n >> 8, n >> 16, n >> 24, key};
	return fwrite(head, 1, 5, stdout) == 5 && fwrite(data, 1, n, stdout) == n && fflush(stdout) == 0;
}

static void open_encoder(const AVCodec *codec) {
	avcodec_free_context(&encoder);
	AVCodecContext *c = avcodec_alloc_context3(codec);
	c->width = width;
	c->height = height;
	c->pix_fmt = AV_PIX_FMT_YUV420P;
	/* A JPEG's own colors, passed on as they are. */
	c->color_range = AVCOL_RANGE_JPEG;
	c->colorspace = AVCOL_SPC_SMPTE170M;
	/* Only for sharing out the bits. Pictures come when the page moves. */
	c->time_base = (AVRational){1, 60};
	c->framerate = (AVRational){60, 1};
	c->gop_size = 1 << 20;
	c->max_b_frames = 0;
	c->flags |= AV_CODEC_FLAG_LOW_DELAY;
	c->rc_max_rate = 40000000;
	c->rc_buffer_size = 40000000;
	int nvidia = strstr(codec->name, "nvenc") != NULL;
	av_opt_set(c->priv_data, "preset", nvidia ? "p4" : "veryfast", 0);
	av_opt_set(c->priv_data, "tune", nvidia ? "ull" : "zerolatency", 0);
	av_opt_set(c->priv_data, "profile", "high", 0);
	if (nvidia) {
		av_opt_set(c->priv_data, "rc", "vbr", 0);
		av_opt_set(c->priv_data, "cq", "23", 0);
		av_opt_set(c->priv_data, "delay", "0", 0);
		av_opt_set(c->priv_data, "zerolatency", "1", 0);
	} else {
		av_opt_set(c->priv_data, "crf", "23", 0);
	}
	if (avcodec_open2(c, codec, NULL) < 0) avcodec_free_context(&c);
	encoder = c;
}

int main(int argc, char **argv) {
	const AVCodec *jpeg = avcodec_find_decoder(AV_CODEC_ID_MJPEG);
	const AVCodec *codec = avcodec_find_encoder_by_name(argc > 1 ? argv[1] : "h264_nvenc");
	AVCodecContext *decoder = jpeg ? avcodec_alloc_context3(jpeg) : NULL;
	av_log_set_level(AV_LOG_ERROR);
	if (!codec || !decoder) return fprintf(stderr, "no such encoder\n"), 1;
	decoder->thread_count = 1;
	if (avcodec_open2(decoder, jpeg, NULL) < 0) return 1;
	AVPacket *in = av_packet_alloc(), *out = av_packet_alloc();
	AVFrame *picture = av_frame_alloc();
	uint8_t head[4];
	for (int64_t at = 0; whole(head, 4); at++) {
		uint32_t n = head[0] | head[1] << 8 | head[2] << 16 | (uint32_t)head[3] << 24;
		if (!n || n > 64u << 20 || av_new_packet(in, n) < 0 || !whole(in->data, n)) return 1;
		int read = avcodec_send_packet(decoder, in) >= 0 && avcodec_receive_frame(decoder, picture) >= 0;
		av_packet_unref(in);
		int fits = read && (picture->format == AV_PIX_FMT_YUVJ420P || picture->format == AV_PIX_FMT_YUV420P);
		if (fits) {
			/* H.264 has no odd sizes at 4:2:0: the last row or column of dots goes. */
			picture->width &= ~1;
			picture->height &= ~1;
			if (picture->width != width || picture->height != height) {
				width = picture->width;
				height = picture->height;
				open_encoder(codec);
			}
		}
		if (!fits || !encoder) {
			av_frame_unref(picture);
			if (!say(NULL, 0, 0)) return 0;
			continue;
		}
		picture->format = AV_PIX_FMT_YUV420P;
		picture->color_range = AVCOL_RANGE_JPEG;
		picture->pict_type = AV_PICTURE_TYPE_NONE;
		picture->pts = at;
		int sent = avcodec_send_frame(encoder, picture);
		av_frame_unref(picture);
		/* One that does not come out at once would be taken for the answer to the next. */
		if (sent < 0 || avcodec_receive_packet(encoder, out) < 0) return fprintf(stderr, "no picture came out\n"), 1;
		int heard = say(out->data, out->size, !!(out->flags & AV_PKT_FLAG_KEY));
		av_packet_unref(out);
		if (!heard) return 0;
	}
	return 0;
}
