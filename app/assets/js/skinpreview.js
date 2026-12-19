function render(canvas, image, model) {
    const scale = image.naturalWidth / 64
    const modern = image.naturalHeight === 64 * scale
    if (!Number.isInteger(scale) || scale < 1 || (!modern && image.naturalHeight !== 32 * scale)) {
        throw new Error('Unsupported skin dimensions')
    }

    const ctx = canvas.getContext('2d')
    const arm = modern && model === 'slim' ? 3 : 4
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = false

    function draw(sx, sy, width, height, x, y, mirror = false) {
        ctx.save()
        ctx.translate(mirror ? x + width : x, y)
        if (mirror) ctx.scale(-1, 1)
        ctx.drawImage(image, sx * scale, sy * scale, width * scale, height * scale, 0, 0, width, height)
        ctx.restore()
    }

    draw(8, 8, 8, 8, 4, 0)
    draw(20, 20, 8, 12, 4, 8)
    draw(44, 20, arm, 12, 4 - arm, 8)
    draw(4, 20, 4, 12, 4, 20)
    if (modern) {
        draw(36, 52, arm, 12, 12, 8)
        draw(20, 52, 4, 12, 8, 20)
        draw(20, 36, 8, 12, 4, 8)
        draw(44, 36, arm, 12, 4 - arm, 8)
        draw(52, 52, arm, 12, 12, 8)
        draw(4, 36, 4, 12, 4, 20)
        draw(4, 52, 4, 12, 8, 20)
    } else {
        draw(44, 20, arm, 12, 12, 8, true)
        draw(4, 20, 4, 12, 8, 20, true)
    }
    draw(40, 8, 8, 8, 4, 0)
}

exports.render = render
