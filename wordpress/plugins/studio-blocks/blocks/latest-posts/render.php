<?php
/**
 * Render del bloque studio/latest-posts.
 *
 * Variables disponibles (las inyecta WordPress): $attributes, $content, $block.
 *
 * @package StudioBlocks
 */

defined( 'ABSPATH' ) || exit;

$studio_blocks_count        = isset( $attributes['postsToShow'] ) ? (int) $attributes['postsToShow'] : 3;
$studio_blocks_count        = max( 1, min( 12, $studio_blocks_count ) );
$studio_blocks_show_date    = ! isset( $attributes['showDate'] ) || (bool) $attributes['showDate'];
$studio_blocks_show_excerpt = ! isset( $attributes['showExcerpt'] ) || (bool) $attributes['showExcerpt'];

$studio_blocks_query = new WP_Query(
	array(
		'post_type'           => 'post',
		'post_status'         => 'publish',
		'posts_per_page'      => $studio_blocks_count,
		'ignore_sticky_posts' => true,
		'no_found_rows'       => true,
	)
);

$studio_blocks_wrapper = get_block_wrapper_attributes( array( 'class' => 'studio-latest-posts' ) );

if ( ! $studio_blocks_query->have_posts() ) {
	printf(
		'<div %1$s><p class="studio-latest-posts__empty">%2$s</p></div>',
		$studio_blocks_wrapper, // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- get_block_wrapper_attributes() ya escapa.
		esc_html__( 'Todavía no hay entradas publicadas.', 'studio-blocks' )
	);
	return;
}
?>
<div <?php echo $studio_blocks_wrapper; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- get_block_wrapper_attributes() ya escapa. ?>>
	<ul class="studio-latest-posts__list">
		<?php
		while ( $studio_blocks_query->have_posts() ) :
			$studio_blocks_query->the_post();
			?>
			<li class="studio-latest-posts__item">
				<a class="studio-latest-posts__title" href="<?php echo esc_url( get_permalink() ); ?>"><?php echo esc_html( get_the_title() !== '' ? get_the_title() : __( '(Sin título)', 'studio-blocks' ) ); ?></a>
				<?php if ( $studio_blocks_show_date ) : ?>
					<time class="studio-latest-posts__date" datetime="<?php echo esc_attr( get_the_date( 'c' ) ); ?>"><?php echo esc_html( get_the_date() ); ?></time>
				<?php endif; ?>
				<?php if ( $studio_blocks_show_excerpt ) : ?>
					<p class="studio-latest-posts__excerpt"><?php echo esc_html( wp_strip_all_tags( get_the_excerpt() ) ); ?></p>
				<?php endif; ?>
			</li>
		<?php endwhile; ?>
	</ul>
</div>
<?php
wp_reset_postdata();
